// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkOrderTimePanel } from "../WorkOrderTimePanel";
import { WorkOrderMaterials } from "../WorkOrderMaterials";
import { pendingUsageKey } from "@/lib/work-order-pending-usage";
const mock = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  insert: vi.fn(),
  recovery: vi.fn(),
  error: { code: "PT409", details: "freyra.version_conflict" } as {
    code: string;
    details?: string;
  },
}));
vi.mock("@/lib/supabase/client", () => ({
  createActorBoundSupabaseClient: () => ({ from: mock.from, rpc: mock.rpc }),
}));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actorId = id(1),
  actionId = id(2),
  scope = { organizationId: id(3), projectId: id(4) };
const onEditing = vi.fn();
let host: HTMLDivElement, root: Root, cache: QueryClient;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => {
  localStorage.clear();
  onEditing.mockClear();
  mock.from.mockReset();
  mock.rpc.mockReset();
  mock.insert.mockReset();
  mock.recovery.mockReset().mockResolvedValue({ data: null, error: null });
  mock.rpc.mockImplementation((name: string) =>
    name === "next_rejected_work_order_day"
      ? {
          abortSignal: async () => ({ data: null, error: null }),
        }
      : Promise.resolve({
          data: [
            {
              id: id(6),
              entry_id: id(6),
              actor_id: actorId,
              material: "DEMO · Planter",
              unit: "stk",
              quantity_milli: 1000,
              version: 1,
              reason: "",
            },
          ],
          error: null,
        }),
  );
  mock.from.mockImplementation((table: string) => {
    const response = Promise.resolve({
      data:
        table === "work_order_time_versions"
          ? [{ id: id(5), minutes: 60, version: 1, reason: "" }]
          : [],
      error: null,
    });
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit", "insert", "match", "ilike"])
      chain[method] = () => chain;
    chain.insert = (payload: unknown) => {
      mock.insert(payload);
      return chain;
    };
    chain.single = async () => ({ data: null, error: mock.error });
    chain.maybeSingle = mock.recovery;
    chain.then = response.then.bind(response);
    return chain;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
});
async function tick() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}
async function fill(label: string, value: string) {
  const field = [...host.querySelectorAll("label")]
    .find((node) => node.textContent?.trim().startsWith(label))
    ?.querySelector("input,textarea") as HTMLInputElement | HTMLTextAreaElement;
  expect(field).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
for (const kind of ["time", "material"] as const) {
  it(`restores the same unresolved ${kind} write when the panel reopens`, async () => {
    mock.error = { code: "23505" };
    mock.recovery.mockResolvedValueOnce({ data: null, error: { code: "offline" } });
    const renderPanel = () =>
      act(async () =>
        root.render(
          <QueryClientProvider client={cache}>
            {kind === "time" ? (
              <WorkOrderTimePanel {...{ scope, actorId, actionId, onEditing }} canWrite />
            ) : (
              <WorkOrderMaterials {...{ scope, actorId, actionId, onEditing }} canWrite />
            )}
          </QueryClientProvider>,
        ),
      );
    const submit = () =>
      act(async () => {
        host
          .querySelector("form")!
          .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });

    await renderPanel();
    await tick();
    await tick();
    const edit = [...host.querySelectorAll("button")].find(
      (node) => node.textContent === (kind === "time" ? "Ret registreret tid" : "Ret mængde"),
    );
    await act(async () => edit!.click());
    await fill(kind === "time" ? "Arbejdstid i minutter" : "Mængde", kind === "time" ? "90" : "2");
    if (kind === "time") await fill("Pause i minutter", "15");
    await fill("Årsag til rettelse", "Fiktiv rettelse");
    await submit();
    const attempted = mock.insert.mock.calls[0][0];
    if (kind === "time") expect(attempted).toMatchObject({ minutes: 75, break_minutes: 15 });
    const key = pendingUsageKey(kind, { ...scope, actorId, actionId });
    expect(JSON.parse(localStorage.getItem(key)!).id).toBe(attempted.id);

    await act(async () => root.unmount());
    cache.clear();
    root = createRoot(host);
    await renderPanel();
    await tick();
    await tick();
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain("Registreringen er gemt på denne enhed");
    if (kind === "time") expect(host.textContent).toContain("Efter pause · 75 min.");
    mock.recovery.mockResolvedValueOnce({
      data: {
        ...attempted,
        actor_id: actorId,
        ...(kind === "time" ? { break_minutes: 3 } : { quantity_milli: 2001 }),
      },
      error: null,
    });
    await submit();
    expect(host.querySelector("form")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(key)!).id).toBe(attempted.id);
    mock.recovery.mockResolvedValueOnce({ data: { ...attempted, actor_id: actorId }, error: null });
    await submit();
    expect(mock.insert.mock.calls[1][0]).toEqual(attempted);
    expect(mock.insert.mock.calls[2][0]).toEqual(attempted);
    expect(localStorage.getItem(key)).toBeNull();
    expect(host.querySelector("form")).toBeNull();
  });

  it.each([
    [{ code: "PT409", details: "freyra.version_conflict" }, false],
    [{ code: "PT409" }, true],
    [{ code: "40001" }, false],
  ] as const)(
    `keeps the ${kind} draft and distinguishes cancellation for %j`,
    async (error, cancelled) => {
      mock.error = error;
      await act(async () =>
        root.render(
          <QueryClientProvider client={cache}>
            {kind === "time" ? (
              <WorkOrderTimePanel {...{ scope, actorId, actionId, onEditing }} canWrite />
            ) : (
              <WorkOrderMaterials {...{ scope, actorId, actionId, onEditing }} canWrite />
            )}
          </QueryClientProvider>,
        ),
      );
      await tick();
      await tick();
      const edit = [...host.querySelectorAll("button")].find(
        (node) => node.textContent === (kind === "time" ? "Ret registreret tid" : "Ret mængde"),
      );
      expect(edit).toBeTruthy();
      await act(async () => edit!.click());
      await fill(
        kind === "time" ? "Arbejdstid i minutter" : "Mængde",
        kind === "time" ? "90" : "2",
      );
      await fill("Årsag til rettelse", "DEMO · Bevar kladden");
      await act(async () => {
        host
          .querySelector("form")!
          .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await tick();
      const alert = host.querySelector('[role="alert"]')?.textContent ?? "";
      expect(alert.includes("Opgaven er aflyst")).toBe(cancelled);
      expect(alert.length).toBeGreaterThan(10);
      expect(host.querySelector("form")).not.toBeNull();
      expect(onEditing).toHaveBeenLastCalledWith(true);
    },
  );
}
