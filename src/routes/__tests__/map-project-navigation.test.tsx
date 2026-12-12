// @vitest-environment jsdom
import React, { act, createContext, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { saveDashboardReturn } from "@/lib/dashboard-return";
import { emptyManagerWorkOrderFilters } from "@/lib/manager-work-orders";
import { AppSidebar } from "@/components/AppSidebar";
import { ProjectContextBoundary } from "@/components/ProjectContextBoundary";
import { Route as workOrders } from "../app.work-orders";

const load = vi.hoisted(() => vi.fn());
const context = createContext<unknown>(null);
vi.mock("@/lib/auth", () => ({ useAuth: () => React.useContext(context) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/manager-work-orders.functions", () => ({ listManagerWorkOrders: load }));
vi.mock("@/services/export-service", () => ({}));
vi.mock("@/components/project/CustomerWorkspace", () => ({ CustomerWorkspace: () => null }));
vi.mock("@/components/project/WorkOrderObservationDraftDialog", () => ({
  WorkOrderObservationDraftDialog: () => null,
}));

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const actorId = id(1),
  organizationId = id(2),
  north = id(3),
  meadow = id(4);
const inactive = id(5);
function saveFilter(projectId: string) {
  saveDashboardReturn({
    actorId,
    organizationId,
    filters: { ...emptyManagerWorkOrderFilters(), projectId },
    order: "priority",
    term: "",
    limit: 8,
    anchor: null,
    scroll: 0,
  });
}
async function settle(ready: () => boolean) {
  await vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(ready()).toBe(true);
    },
    { timeout: 5000, interval: 20 },
  );
}

it.each(["field", "project_manager"])(
  "viser kun den valgte sag og en sikker retur ved afvisning for %s",
  async (myRole) => {
    vi.stubGlobal("scrollTo", vi.fn());
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    sessionStorage.clear();
    saveFilter(meadow);
    sessionStorage.setItem(
      `freyra-manager-work-orders/v1:${actorId}:${organizationId}`,
      JSON.stringify({
        view: "map",
        mapOrigin: north,
        filters: { ...emptyManagerWorkOrderFilters(), projectId: meadow, search: "Engen" },
      }),
    );
    const projects = [
      { id: meadow, slug: "engen", name: "Engen", myRole },
      { id: north, slug: "proevepark-nord", name: "Prøvepark Nord", myRole },
    ];
    const org = { id: organizationId, name: "Prøveorganisation", projects };
    load.mockReset().mockResolvedValue({
      items: [],
      projects,
      assignees: [],
      nextCursor: null,
      selectionToken: "a".repeat(64),
      totals: { matchingJobs: 0, mappedJobs: 0, unmappedJobs: 0, positions: 0 },
      waitingJobs: 0,
      statusTotals: [],
    });
    const rootRoute = createRootRoute();
    const app = createRoute({
      getParentRoute: () => rootRoute,
      path: "/app",
      component: function Layout() {
        const [projectId, selectProject] = useState(north);
        const currentProject = projects.find((p) => p.id === projectId);
        return (
          <context.Provider
            value={{
              user: { id: actorId },
              orgId: organizationId,
              currentOrg: org,
              organizations: [org],
              projectId,
              currentProject,
              selectProject,
            }}
          >
            <AppSidebar />
            <ProjectContextBoundary>
              <span data-current={projectId}>{currentProject?.name}</span>
              <Outlet />
            </ProjectContextBoundary>
          </context.Provider>
        );
      },
    });
    const target = createRoute({ getParentRoute: () => app, path: "$", component: () => <div /> });
    const mine = createRoute({
      getParentRoute: () => rootRoute,
      path: "/opgaver",
      component: () => <h1>Mine opgaver</h1>,
    });
    const orders = workOrders.update({ path: "/work-orders", getParentRoute: () => app } as never);
    const router = createRouter({
      routeTree: rootRoute.addChildren([app.addChildren([orders, target]), mine]),
      history: createMemoryHistory({ initialEntries: ["/app/work-orders?view=map"] }),
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const cache = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
    const mapLink = () =>
      [...host.querySelectorAll<HTMLAnchorElement>("nav a")].find(
        (a) => a.textContent === "Kort og fotos",
      )!;
    const shortcuts = () => [
      ...host.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Kort og fotos i en sag"] a'),
    ];
    async function checkMap(project: string) {
      await settle(
        () => shortcuts().length === 2 && shortcuts()[0].pathname === "/app/projects/" + project,
      );
      expect(host.querySelector("[data-current]")?.getAttribute("data-current")).toBe(project);
      expect(shortcuts().map((a) => a.pathname)).toEqual(Array(2).fill("/app/projects/" + project));
      expect(load.mock.calls.at(-1)![0].data.filters.projectId).toBe(project);
    }
    try {
      await act(async () => {
        await router.load();
        root.render(
          <QueryClientProvider client={cache}>
            <RouterProvider router={router} />
          </QueryClientProvider>,
        );
      });
      await checkMap(north);
      expect(
        load.mock.calls.every(
          ([{ data }]) => data.filters.projectId === north && !data.filters.search,
        ),
      ).toBe(true);
      await act(async () => {
        await router.navigate({ to: "/app/work-orders", search: { view: "map", project: meadow } });
      });
      await checkMap(meadow);
      await act(async () => {
        await router.navigate({ to: "/app/projects/$slug", params: { slug: "proevepark-nord" } });
      });
      await settle(
        () => host.querySelector("[data-current]")?.getAttribute("data-current") === north,
      );
      await act(async () => mapLink().click());
      await checkMap(north);
      await act(async () => {
        await router.navigate({ to: "/app/overview" });
      });
      expect(new URL(mapLink().href).searchParams.get("project")).toBe(meadow);
      await act(async () => saveFilter(north));
      expect(new URL(mapLink().href).searchParams.get("project")).toBe(north);
      await act(async () => saveFilter(meadow));
      await act(async () => mapLink().click());
      await checkMap(meadow);
      const select = host.querySelector<HTMLSelectElement>(
        'form[aria-label="Filtrér arbejdsordrer"] select',
      )!;
      await act(async () => {
        select.value = north;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await checkMap(meadow);
      await act(async () => {
        select.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await checkMap(north);
      expect(router.state.location.search).toEqual({ view: "map", project: north });
      const reset = [...host.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Nulstil filtre",
      )!;
      await act(async () => reset.click());
      await settle(() => shortcuts()[0]?.pathname === "/app/projects");
      expect(router.state.location.search).toEqual({ view: "map", scope: "all" });
      expect(load.mock.calls.at(-1)![0].data.filters.projectId).toBeNull();
      const before = load.mock.calls.length;
      await act(async () => {
        await router.navigate({
          to: "/app/work-orders",
          search: { view: "map", project: inactive },
        });
      });
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "Projektet er ikke tilgængeligt",
      );
      expect(load.mock.calls.length).toBe(before);
      expect(shortcuts()).toHaveLength(0);
      await act(async () => {
        await router.navigate({ to: "/app/projects/$slug", params: { slug: "udgaaet-sag" } });
      });
      const recovery = host.querySelector<HTMLAnchorElement>('[role="alert"] a[href="/opgaver"]')!;
      expect(recovery).toBeTruthy();
      await act(async () => recovery.click());
      expect(router.state.location.href).toBe("/opgaver");
      expect(host.querySelector("h1")?.textContent).toBe("Mine opgaver");
    } finally {
      await act(async () => root.unmount());
      cache.clear();
      host.remove();
      sessionStorage.clear();
      vi.unstubAllGlobals();
    }
  },
);
