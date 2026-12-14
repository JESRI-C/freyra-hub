// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePhotoAtlas } from "@/lib/photo-atlas";
const m = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), sources: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/components/maps/MapEditorMap", () => ({ MapEditorMap: () => null }));
vi.mock("../FieldPhotoPositionsPanel", () => ({ FieldPhotoPositionsPanel: () => null }));
vi.mock("@/services/photo-atlas-service", () => ({
  listPhotoAtlasSources: m.sources,
  loadPhotoAtlas: m.load,
  listPhotoAtlasReviews: async () => [],
  latestPhotoAtlasReviews: () => new Map(),
  savePhotoAtlasReview: m.save,
  importPhotoAtlas: vi.fn(),
}));
import { ProjectPhotoAtlas } from "../ProjectPhotoAtlas";
const scope = {
  projectId: "00000000-0000-4000-8000-000000000001",
  organizationId: "00000000-0000-4000-8000-000000000002",
};
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, cache: QueryClient;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
async function render(available: boolean, metadata: Record<string, unknown> = {}) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <ProjectPhotoAtlas
          scope={scope}
          projectName="Pilot"
          organizationName="Test"
          purpose="Pleje"
          canEdit
          mediaAvailable={available}
          media={[
            { id: "foto-1", projectId: scope.projectId, title: "Liveoriginal", metadata } as never,
          ]}
        />
      </QueryClientProvider>,
    ),
  );
  await flush();
}
function observation() {
  return [...document.querySelectorAll("label")]
    .find((label) => label.firstChild?.textContent?.trim() === "Synligt på fotoet")!
    .querySelector("textarea")!;
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  m.sources.mockResolvedValue([
    {
      id: "atlas",
      title: "Gemt atlas",
      project_id: scope.projectId,
      created_at: "2026-11-01T12:00:00Z",
    },
  ]);
  m.load.mockResolvedValue({
    ...parsePhotoAtlas(
      JSON.stringify({
        photos: [
          {
            id: "foto-1",
            filename: "foto.jpg",
            source: "https://original.example/photo",
            section_id: "N2",
            image: "data:image/png;base64,AAAA",
          },
        ],
      }),
    ),
    evidenceId: "atlas",
    checksum: "a".repeat(64),
  });
  m.save.mockResolvedValue({});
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
describe("retained atlas during unavailable signed-media list", () => {
  async function waitForReady(check: () => boolean) {
    await vi.waitFor(
      async () => {
        await flush();
        expect(check()).toBe(true);
      },
      { timeout: 5000 },
    );
  }
  async function openFirst() {
    await waitForReady(() => !!host.querySelector("h3"));
    await act(async () => host.querySelector("h3")!.closest("button")!.click());
    await waitForReady(() => !!document.querySelector('[role="dialog"] img'));
  }
  const place = { section_id: "N2", station_m: 150, evidence_version: 2, registration_version: 2 };
  it.each([
    ["sted", { ...place, section_id: "N1", station_m: 90 }],
    ["station", { ...place, station_m: 90 }],
    ["bilagsversion", { ...place, evidence_version: 1 }],
    ["registrering", { ...place, registration_version: 3 }],
  ] as const)("lukker et åbent foto ved ændret %s med samme billed-id", async (_, next) => {
    await render(true, place);
    await openFirst();
    await render(true, next);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).not.toContain("Fortsæt ved");
    expect(host.textContent).toContain("Billedets sted, version eller adgang er ændret");
  });
  it("viser ikke et andet atlas eller en anden sags foto ved tilbagetrækning", async () => {
    await render(true);
    await openFirst();
    m.sources.mockResolvedValueOnce([
      {
        id: "atlas",
        project_id: "anden-sag",
        title: "Fremmed",
        created_at: "2026-11-01T12:00:00Z",
      },
      {
        id: "nyt",
        project_id: scope.projectId,
        title: "Alternativ",
        created_at: "2026-11-01T12:00:00Z",
      },
    ]);
    await act(async () => {
      await cache.invalidateQueries({ queryKey: ["photo-atlas-sources"] });
    });
    await waitForReady(() => !!host.textContent?.includes("Vælg et andet atlas"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector("select")?.value).toBe("");
    expect(host.textContent).not.toContain("Fremmed");
    expect(host.textContent).toContain("Alternativ");
    expect(m.load).toHaveBeenCalledTimes(1);
    expect(host.querySelector("img")).toBeNull();
  });
  it("rydder et åbent billede hvis den private kilde afvises ved genopslag", async () => {
    await render(true);
    await openFirst();
    m.sources.mockRejectedValueOnce(new Error("Ingen adgang"));
    await act(async () => {
      await cache.invalidateQueries({ queryKey: ["photo-atlas-sources"] });
    });
    await waitForReady(() => !!host.textContent?.includes("Hent listen igen"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });
  it("afviser et forsinket atlas efter tilbagetrækning og kræver en frisk forespørgsel", async () => {
    let finish!: (data: unknown) => void;
    m.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render(true);
    await waitForReady(() => m.load.mock.calls.length === 1);
    await render(false);
    await act(async () => {
      finish({
        photos: [{ id: "P1", filename: "tilbagekaldt.jpg", image: "data:image/png;base64,AAAA" }],
        evidenceId: "atlas",
        checksum: "f".repeat(64),
      });
    });
    await flush();
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).not.toContain("tilbagekaldt.jpg");
    await render(true);
    await waitForReady(() => !!host.querySelector("h3"));
    expect(m.load).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("foto.jpg");
    expect(host.textContent).not.toContain("tilbagekaldt.jpg");
  });
  it("genbruger ikke billedets zoom eller åbne vurdering ved en ny fil med samme id", async () => {
    await render(true);
    await openFirst();
    m.load.mockResolvedValueOnce({
      ...parsePhotoAtlas(
        JSON.stringify({ photos: [{ id: "foto-1", filename: "syd.jpg", section_id: "N1" }] }),
      ),
      evidenceId: "atlas",
      checksum: "b".repeat(64),
    });
    await act(async () => {
      await cache.invalidateQueries({ queryKey: ["photo-atlas"] });
    });
    await waitForReady(() => !!host.querySelector("h3")?.textContent?.includes("syd.jpg"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).not.toContain("Fortsæt ved");
  });
  it("keeps the real portal review draft but blocks stale-list actions until media is checked again", async () => {
    await render(true);
    await flush();
    const photo = [...host.querySelectorAll("button")].find(
      (button) =>
        button.textContent?.includes("foto-1") && button.textContent?.includes("foto.jpg"),
    )!;
    expect(photo).toBeTruthy();
    await act(async () => photo.click());
    await flush();
    const input = observation();
    expect(host.contains(input)).toBe(false); // Real Dialog portal, outside the route container.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        input,
        "Ugemt faglig observation",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await render(false);
    expect(document.querySelector("img")).toBeNull();
    expect(observation()).toBe(input);
    expect(input.value).toBe("Ugemt faglig observation");
    expect(input.disabled).toBe(true);
    const save = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Gem fotogennemgang som ny version",
    )!;
    expect(save.disabled).toBe(true);
    expect(
      [...document.querySelectorAll("a")].some(
        (link) => link.textContent === "Åbn originalens kildehenvisning",
      ),
    ).toBe(false);
    expect(document.body.textContent).not.toContain("Liveoriginal");
    const build = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "Byg fotoatlas fra sagens originaler",
    )!;
    expect(build.disabled).toBe(true);
    await act(async () =>
      input
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(m.save).not.toHaveBeenCalled();
    await render(true);
    expect(observation()).toBe(input);
    expect(input.disabled).toBe(false);
    expect(input.value).toBe("Ugemt faglig observation");
    await act(async () => save.click());
    await flush();
    expect(m.save).toHaveBeenCalledWith(
      scope,
      "atlas",
      "foto-1",
      expect.objectContaining({ observation: "Ugemt faglig observation" }),
      undefined,
    );
  });
});
