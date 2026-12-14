// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { Route as directory } from "../app.program";
import { Route as projects } from "../app.projects.index";

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ currentOrg: { id: "org", role: "member" }, user: { id: "user" } }),
}));
vi.mock("@/lib/supabase/client", () => ({ isSupabaseConfigured: false, supabase: null }));
vi.mock("@/services/projects-service", () => ({
  getProjects: async () => [{ id: "case-b", slug: "park", name: "Prøvepark Nord" }],
}));
vi.mock("@/components/project/ProjectMonitorCard", () => ({ ProjectMonitorCard: () => null }));

describe("Funktionsoversigt og sagsvalg", () => {
  it.each([
    ["Projektkort", "tab:livekort", "/app/projects/case-b", { tab: "livekort" }],
    ["Fotoatlas og upload", "tab:medier", "/app/projects/case-b", { tab: "medier" }],
    [
      "Aflevering",
      "work:submission",
      "/app/projects/case-b",
      { tab: "handlinger", work: "submission" },
    ],
    [
      "Projektets bookingoversigt",
      "work:project-bookings",
      "/app/projects/case-b",
      { tab: "handlinger", taskList: "bookings" },
    ],
    ["AI-rapportudkast", "integration:report-draft", "/app/reports/library", { project: "case-b" }],
    ["Projektets geodatakort", "/app/projects/map/$slug", "/app/projects/map/case-b", {}],
    [
      "Vandløbets centerlinje og delstrækninger",
      "integration:watercourse",
      "/app/projects/case-b",
      { step: "gennemgang" },
    ],
    [
      "Stedbundne vandløbsobservationer",
      "integration:watercourse-observations",
      "/app/projects/case-b",
      { step: "gennemgang" },
    ],
    [
      "Projektets geodatakort",
      "/app/projects/map/$slug",
      "/app/projects/map/case-b",
      {},
      "Vandløbets centerlinje og delstrækninger",
    ],
    [
      "Projektets geodatakort",
      "/app/projects/map/$slug",
      "/app/projects/map/case-b",
      {},
      "Stedbundne vandløbsobservationer",
    ],
  ] as const)(
    "åbner %s i den valgte sag (%#)",
    async (title, tool, path, search, shortcutFrom?: string) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("scrollTo", vi.fn());
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      const cache = new QueryClient();
      const rootRoute = createRootRoute();
      const app = createRoute({ getParentRoute: () => rootRoute, path: "/app" });
      const target = createRoute({
        getParentRoute: () => app,
        path: "$",
        validateSearch: () => ({}),
        component: () => <p>Åbnet</p>,
      });
      // Same file routes as the application, with a marker instead of the destination's data calls.
      const routes = [
        directory.update({ path: "/program", getParentRoute: () => app } as never),
        projects.update({ path: "/projects/", getParentRoute: () => app } as never),
        target,
      ];
      const router = createRouter({
        routeTree: rootRoute.addChildren([app.addChildren(routes)]),
        history: createMemoryHistory({ initialEntries: ["/app/program"] }),
      });
      try {
        await act(async () => {
          await router.load();
          root.render(
            <QueryClientProvider client={cache}>
              <RouterProvider router={router} />
            </QueryClientProvider>,
          );
        });
        const article = [...host.querySelectorAll("article")].find(
          (item) => item.querySelector("h2")?.textContent === (shortcutFrom ?? title),
        );
        const link = [...article!.querySelectorAll("a")].find(
          (a) =>
            a.textContent ===
            (shortcutFrom ? "Vælg projekt til geodatakortet" : "Vælg projekt til " + title),
        );
        expect(link).toBeTruthy();
        await act(async () => {
          link!.closest("details")!.open = true;
          link!.click();
        });
        expect(router.state.location.search).toEqual({ tool });
        expect(host.querySelector("h1")?.textContent).toBe(title);
        const card = host.querySelector<HTMLAnchorElement>('section[aria-label="Dine sager"] a');
        expect(card?.textContent).toContain("Prøvepark Nord");
        await act(async () => card!.click());
        expect(router.state.location.pathname).toBe(path);
        expect(router.state.location.search).toEqual(search);
      } finally {
        await act(async () => root.unmount());
        cache.clear();
        host.remove();
        vi.unstubAllGlobals();
      }
    },
  );
});
