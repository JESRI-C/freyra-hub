// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { WorkOrderUsagePanel } from "../WorkOrderUsagePanel";
const mocks = vi.hoisted(() => ({ load: vi.fn(), audit: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  createActorBoundSupabaseClient: () => ({
    rpc: (name: string, args: unknown) => ({ abortSignal: () => mocks.load(name, args) }),
  }),
}));
vi.mock("@/services/audit-service", () => ({ logProjectExportRequest: mocks.audit }));
vi.mock("@/services/export-service", () => ({
  buildCsv: (rows: unknown) => JSON.stringify(rows),
  downloadCsv: mocks.download,
}));
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const scope = { organizationId: id(1), projectId: id(2) };
const actorId = id(3),
  job = id(4),
  other = id(5);
const response = (approved = 60, actionId = job) => ({
  data: {
    ...scope,
    actionId,
    title: "Kontrollér udløbet",
    estimatedHours: 1.2,
    time: { approved, pending: 0, rejected: 0, breaks: 5 },
    materials: [],
    equipment: [],
  },
  error: null,
});
let host: HTMLDivElement, root: Root, cache: QueryClient;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.load.mockResolvedValue(response());
  mocks.audit.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
});
async function render(actionId = job) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <WorkOrderUsagePanel scope={scope} actionId={actionId} actorId={actorId} />
      </QueryClientProvider>,
    ),
  );
}
async function click(label: string) {
  const button = await vi.waitFor(async () => {
    await act(async () => {});
    const node = [...host.querySelectorAll("button")].find((b) => b.textContent === label);
    expect(node?.disabled).toBe(false);
    return node!;
  });
  await act(async () => button.click());
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(cache.isFetching()).toBe(0);
  });
}
const download = "Hent jobforbrug som CSV";
it("kræver ny gennemgang ved en ændring mellem visning og udtræk", async () => {
  await render();
  expect(mocks.load).not.toHaveBeenCalled();
  await click("Vis forbrug");
  mocks.load.mockResolvedValue(response(65));
  await click(download);
  expect(host.textContent).toContain("Gennemgå de nye tal");
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(mocks.download).not.toHaveBeenCalled();
  await click(download);
  expect(mocks.audit).toHaveBeenCalledWith({
    projectId: scope.projectId,
    actorId,
    entityType: "work_orders",
    filename: "gofreyra-jobforbrug-" + job + ".csv",
    format: "csv",
  });
  expect(mocks.download).toHaveBeenCalledOnce();
  expect(JSON.parse(mocks.download.mock.calls[0][0])[0]).toMatchObject({ Job: job, Faktisk: 65 });
  expect(mocks.load.mock.calls.every(([name]) => name === "get_work_order_usage")).toBe(true);
});
it("afviser data fra det andet job og fjerner tidligere tal ved tab af adgang", async () => {
  await render();
  await click("Vis forbrug");
  expect(host.textContent).toContain("60 min. godkendt");
  mocks.load.mockResolvedValueOnce(response(120, other));
  await click("Opdater");
  expect(host.textContent).toContain("kunne ikke kontrolleres");
  expect(host.textContent).not.toContain("godkendt");
  expect(host.textContent).not.toContain(download);
  expect(mocks.download).not.toHaveBeenCalled();
});
it("henter intet, når registrering af udtrækket fejler", async () => {
  await render();
  await click("Vis forbrug");
  mocks.audit.mockRejectedValueOnce(new Error("Ingen adgang"));
  await click(download);
  expect(host.textContent).toContain("Kontrollér din adgang");
  expect(mocks.download).not.toHaveBeenCalled();
});
it("afslutter et ventende udtræk ved jobskift uden at downloade det gamle job", async () => {
  let finish!: () => void;
  mocks.audit.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await render();
  await click("Vis forbrug");
  await click(download);
  await render(other);
  await act(async () => finish());
  expect(mocks.download).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Kontrollér udløbet");
});
