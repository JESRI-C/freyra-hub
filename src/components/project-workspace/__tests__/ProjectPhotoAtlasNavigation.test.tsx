// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Map as LeafletMap, CircleMarker } from "leaflet";
import { parsePhotoAtlas } from "@/lib/photo-atlas";
import type { AtlasViewState } from "@/lib/atlas-navigation";

const m = vi.hoisted(() => ({ maps: [] as LeafletMap[], fit: vi.fn(), save: vi.fn() }));
// Real Leaflet geometry and events. Size the jsdom map and replace the remote basemap.
vi.mock("@geoman-io/leaflet-geoman-free", () => ({}));
vi.mock("leaflet", async (original) => {
  const L = await original<typeof import("leaflet")>();
  Object.defineProperty(L.Browser, "svg", { value: true, configurable: true });
  return {
    ...L,
    map: (container: HTMLElement, options: import("leaflet").MapOptions) => {
      Object.defineProperties(container, {
        clientWidth: { value: 640 },
        clientHeight: { value: 380 },
      });
      const map = L.map(container, { ...options, zoomAnimation: false, fadeAnimation: false });
      const fit = map.fitBounds.bind(map);
      map.fitBounds = (...args) => {
        m.fit();
        return fit(...args);
      };
      m.maps.push(map);
      return map;
    },
    tileLayer: () => Object.assign(L.layerGroup(), { bringToBack: vi.fn() }),
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("../FieldPhotoPositionsPanel", () => ({ FieldPhotoPositionsPanel: () => null }));
vi.mock("@/services/photo-atlas-service", () => ({
  listPhotoAtlasSources: async ({ projectId }: { projectId: string }) =>
    ["atlas-1", "atlas-2"].map((id) => ({
      id,
      project_id: projectId,
      title: id,
      created_at: "2026-11-01T12:00:00Z",
    })),
  loadPhotoAtlas: async (_scope: unknown, id: string) => ({
    ...parsePhotoAtlas(
      JSON.stringify({
        photos: [
          {
            id: "F01",
            filename: "Nord.jpg",
            lat: 55.1,
            lon: 9.1,
            image:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          },
          { id: "F02", filename: "Syd.jpg", lat: 55.2, lon: 9.3 },
          { id: "F03", filename: "Ingen.jpg" },
        ],
      }),
    ),
    evidenceId: id,
    checksum: "a".repeat(64),
  }),
  listPhotoAtlasReviews: async () => [],
  latestPhotoAtlasReviews: () => new Map(),
  savePhotoAtlasReview: m.save,
  importPhotoAtlas: vi.fn(),
}));
import { ProjectPhotoAtlas } from "../ProjectPhotoAtlas";

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, cache: QueryClient;
let view: AtlasViewState | undefined;
function Page({ project, visible, actor }: { project: string; visible: boolean; actor: string }) {
  const [remembered, remember] = useState<AtlasViewState>();
  view = remembered;
  return visible ? (
    <ProjectPhotoAtlas
      actorId={actor}
      scope={{ organizationId: "org", projectId: project }}
      projectName={project}
      organizationName="Test"
      purpose="Pleje"
      canEdit
      media={[]}
      initialView={remembered}
      onRemember={remember}
    />
  ) : null;
}
async function waitFor(condition: () => boolean) {
  for (let n = 0; n < 400; n++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    if (condition()) return;
  }
  throw new Error("Visningen blev ikke klar: " + host.textContent?.slice(0, 350));
}
async function render(visible = true, project = "Nord", actor = "leder") {
  // Keep the host mounted to also test the atlas's own scope guard.
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <Page actor={actor} project={project} visible={visible} />
      </QueryClientProvider>,
    ),
  );
  if (visible) await waitFor(() => !!host.querySelector("h3"));
}
function button(text: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
}
function disclosure(text: string) {
  return [...host.querySelectorAll("summary")].find((s) => s.textContent?.includes(text))!
    .parentElement as HTMLDetailsElement;
}
function markers(map: LeafletMap) {
  const result: CircleMarker[] = [];
  map.eachLayer((l) => {
    if ("getRadius" in l) result.push(l as CircleMarker);
  });
  return result;
}
async function openMap() {
  const details = disclosure("Kort over kamerapositioner");
  if (!details.open) await act(async () => details.querySelector("summary")!.click());
  await waitFor(() => !!m.maps.length && markers(m.maps.at(-1)!).length === 2);
  return m.maps.at(-1)!;
}
async function closePhoto() {
  await act(async () => button("Close", document.querySelector('[role="dialog"]')!).click());
  await waitFor(() => !document.querySelector('[role="dialog"]'));
}
function changeInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  m.maps.length = 0;
  vi.clearAllMocks();
  view = undefined;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
});

it("returns from a real dialog and another tab with the exact map, photo, image zoom and scroll offsets", async () => {
  await render();
  expect(m.maps).toHaveLength(0);
  const map = await openMap();
  expect(m.fit).toHaveBeenCalledTimes(1);
  expect(markers(map)[0].getPopup()).toBeUndefined();
  const center = [55.123456, 9.123456] as [number, number];
  await act(async () => {
    map.setView(center, 17, { animate: false });
  });
  expect(view?.mapView).toEqual({ lat: center[0], lng: center[1], zoom: 17 });
  await act(async () => {
    markers(map)[0].fire("click");
  });
  const zoom = () => document.querySelector<HTMLInputElement>('[aria-label="Billedzoom"]')!;
  const image = () => document.querySelector<HTMLImageElement>('[role="dialog"] img')!;
  await act(async () => changeInput(zoom(), "2.5"));
  image().parentElement!.scrollTop = 123;
  image().parentElement!.scrollLeft = 77;
  await closePhoto();
  await waitFor(
    () => document.activeElement?.getAttribute("aria-label") === "Kort over kamerapositioner",
  );
  expect(view?.imageView).toEqual({ zoom: 2.5, top: 123, left: 77, id: "F01" });
  expect(view?.lastId).toBe("F01");
  expect(markers(map)[0].getRadius()).toBe(10);
  expect(map.getZoom()).toBe(17);
  expect(m.fit).toHaveBeenCalledTimes(1);
  await render(false);
  await render();
  expect(disclosure("Kort over kamerapositioner").open).toBe(true);
  const returned = await openMap();
  expect(returned).not.toBe(map);
  expect(returned.getCenter()).toMatchObject({ lat: center[0], lng: center[1] });
  expect(returned.getZoom()).toBe(17);
  expect(m.fit).toHaveBeenCalledTimes(1);
  await act(async () => button("Fortsæt ved F01").click());
  expect(zoom().value).toBe("2.5");
  await act(async () => {
    image().dispatchEvent(new Event("load"));
  });
  expect(image().parentElement).toMatchObject({ scrollTop: 123, scrollLeft: 77 });
  await act(async () => button("Gem fotogennemgang som ny version").click());
  await waitFor(() => !document.querySelector('[role="dialog"]'));
  expect(m.save).toHaveBeenCalledOnce();
  expect(view?.imageView?.zoom).toBe(2.5);
  expect(returned.getZoom()).toBe(17);
  expect(m.fit).toHaveBeenCalledTimes(1);
  await act(async () => disclosure("Kort over kamerapositioner").querySelector("summary")!.click());
  await waitFor(() => !view?.mapOpen && !host.querySelector(".leaflet-container"));
  const reopened = await openMap();
  expect(reopened.getCenter()).toMatchObject({ lat: center[0], lng: center[1] });
  expect(reopened.getZoom()).toBe(17);
  expect(m.fit).toHaveBeenCalledTimes(1);
});

it("keeps a photo without a camera position in the list and resets selection when filtered", async () => {
  await render();
  const map = await openMap();
  expect(markers(map).map((p) => p.getLatLng().lat)).toEqual([55.1, 55.2]);
  const missing = disclosure("Uden kameraposition");
  await act(async () => missing.querySelector("summary")!.click());
  await waitFor(() => !!view?.missingOpen);
  await act(async () => button("F03", missing).click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "Kameraposition: Mangler",
  );
  await closePhoto();
  await waitFor(() => document.activeElement === button("F03", missing));
  expect(markers(map)).toHaveLength(2);
  expect(markers(map).some((marker) => marker.getRadius() === 10)).toBe(false);
  await act(async () => changeInput(host.querySelector('input[type="search"]')!, "F03"));
  expect(view).toMatchObject({
    mapOpen: false,
    mapView: null,
    lastId: null,
    imageView: null,
    missingOpen: false,
  });
  await act(async () => disclosure("Kort over kamerapositioner").querySelector("summary")!.click());
  await waitFor(() => !!host.textContent?.includes("Kamerapositioner mangler"));
  expect(m.maps).toHaveLength(1);
  expect(host.querySelector("h3")?.textContent).toContain("F03");
});

it("clears location and image state across sources, projects and user sessions with identical IDs", async () => {
  await render();
  async function select() {
    const map = await openMap();
    await act(async () => {
      map.setView([54.884, 9.419], 16, { animate: false });
    });
    await act(async () => {
      markers(map)[0].fire("click");
    });
    await closePhoto();
    expect(view).toMatchObject({ mapOpen: true, lastId: "F01", mapView: { zoom: 16 } });
  }
  const reset = () =>
    expect(view).toMatchObject({ mapView: null, mapOpen: false, lastId: null, imageView: null });
  await select();
  const source = host.querySelector("select")!;
  await act(async () => {
    source.value = "atlas-2";
    source.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitFor(() => view?.source === "atlas-2" && !!host.querySelector("h3"));
  reset();
  await select();
  await render(true, "Syd");
  reset();
  expect(view?.source).toBe("atlas-1");
  await select();
  await render(true, "Syd", "anden bruger");
  reset();
});
