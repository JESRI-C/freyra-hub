// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkOrderPhotoRoom } from "../WorkOrderPhotoRoom";
import type { PhotoEntry } from "@/services/work-order-photo-room";

const m = vi.hoisted(() => ({ room: vi.fn(), photos: vi.fn(), series: vi.fn(), image: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/services/work-order-photo-room", async (original) => ({
  ...(await original<typeof import("@/services/work-order-photo-room")>()),
  fetchPhotoRoom: m.room,
  fetchRoomPhotos: m.photos,
  fetchSeriesPhotos: m.series,
  getRoomPhotoUrl: m.image,
}));
const scope = {
  actionId: "action",
  projectId: "project",
  organizationId: "org",
  title: "Bevar brinken",
  projectName: "Byggeplads ved åen",
  planId: null,
  canUpload: false,
  scopedContributor: true,
};
let root: ReturnType<typeof createRoot>, host: HTMLDivElement, cache: QueryClient;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  m.room.mockResolvedValue(scope);
  const base = {
    note: "Afmærkning ved sydlig brink",
    registered_at: "2026-12-01T10:00:00Z",
    captured_at: null,
    position: null,
    observed_position: null,
    position_note: null,
    contributor_id: "photographer-12345",
  };
  m.photos.mockResolvedValue([
    {
      ...base,
      id: "first",
      title: "Før anlæg",
      contributor_name: "Anna",
      contributor_role: "site_manager",
    },
    {
      ...base,
      id: "second",
      title: "Tilsyn",
      contributor_name: "Bo",
      contributor_role: "municipality",
      position: { lat: 55, lng: 10 },
    },
  ]);
  m.image.mockImplementation(async (_actor: string, entry: PhotoEntry) => "/private/" + entry.id);
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.restoreAllMocks();
});
async function open(report?: "sag" | "punkt") {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <WorkOrderPhotoRoom actorId="user" actionId="action" report={report} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await flush();
    expect(
      host.querySelectorAll("figure img").length === 2 || !!host.querySelector("[role=alert]"),
    ).toBe(true);
  });
}
it("shows construction and municipal contributions, original GPS and the missing GPS state together", async () => {
  await open();
  expect(
    [...host.querySelectorAll("figure img")].map((image) => image.getAttribute("alt")),
  ).toEqual(["Før anlæg", "Tilsyn"]);
  expect(host.textContent).toContain("Byggeledelse · Anna");
  expect(host.textContent).toContain("Kommune · Bo");
  expect(host.textContent).toContain("55.00000, 10.00000");
  expect(host.textContent).toContain("ingen GPS-oplysninger");
  expect(host.querySelector("input[type=file]")).toBeNull();
});
it("reopens the scoped gallery when the room request failed before reconnection", async () => {
  m.room.mockRejectedValueOnce(new Error("Ingen forbindelse"));
  await open();
  expect(host.querySelector("[role=alert]")?.textContent).toBe("Ingen forbindelse");
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  await flush();
  expect(m.room).toHaveBeenLastCalledWith("user", "action");
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(host.querySelectorAll("figure")).toHaveLength(2);
});
it("prints the full log only after both originals can be decoded", async () => {
  await open();
  const images = [...host.querySelectorAll("img")];
  const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
  images[0].decode = vi.fn().mockResolvedValue(undefined);
  images[1].decode = vi.fn().mockRejectedValue(new Error("download failed"));
  const button = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "Udskriv samlet fotolog",
  )!;
  await act(async () => button.click());
  await flush();
  expect(print).not.toHaveBeenCalled();
  expect(host.querySelector("[role=alert]")).toBeTruthy();
  images[1].decode = vi.fn().mockResolvedValue(undefined);
  await act(async () => button.click());
  await flush();
  expect(print).toHaveBeenCalledTimes(1);
});
it("reports visible phases together with missing documentation and the submission reference", async () => {
  const jobs = [
    {
      action_id: "action",
      title: "Markér brinken",
      checkpoint: "Brink",
      phase: "before",
      submission_version: 2,
      submission_id: "test-aflevering",
    },
    {
      action_id: "next",
      title: "Kontrollér brinken",
      checkpoint: "Brink",
      phase: "during",
      submission_version: null,
      submission_id: null,
    },
  ];
  const entries = ((await m.photos()) as PhotoEntry[]).map((photo, i) => ({
    ...photo,
    job: jobs[i],
  }));
  m.series.mockResolvedValue({ jobs, entries });
  await open("punkt");
  expect(m.series).toHaveBeenCalledWith("user", scope, true);
  expect(host.textContent).toContain("Før arbejdet · 1 foto");
  expect(host.textContent).toContain("Under arbejdet · 1 foto");
  expect(host.textContent).toContain("Efter arbejdet · Ingen synlig fotodokumentation");
  expect(host.textContent).toContain("Afleveringsversion 2 · test-aflevering");
  expect(host.querySelector("input[type=file]")).toBeNull();
});
it("does not fetch images or render upload controls when the job is unavailable", async () => {
  m.room.mockRejectedValue(new Error("Ingen adgang"));
  await open();
  expect(host.querySelector("[role=alert]")?.textContent).toBe("Ingen adgang");
  expect(m.photos).not.toHaveBeenCalled();
  expect(m.image).not.toHaveBeenCalled();
});
