// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppSidebar, MobileSidebarTrigger } from "../AppSidebar";

const user = vi.hoisted(() => ({ myRole: "project_manager" }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    currentOrg: { name: "Testorganisation", projects: [{ myRole: user.myRole }] },
    currentProject: null,
  }),
}));

describe("current main menu item through the real router", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each<[string, string, "mobile-field"?]>([
    ["/app/work-orders?view=planning", "/app/work-orders?view=planning"],
    ["/app/work-orders?view=customers", "/app/work-orders?view=customers"],
    ["/app/work-orders?view=map", "/app/work-orders?view=map"],
    ["/app/work-orders?view=list", "/app/work-orders"],
    ["/app/program?visning=skyhost", "/app/program?visning=skyhost"],
    ["/app/overview", "/app/overview"],
    ["/app/connect/map", "/app/connect/map"],
    ["/app/connect/registry?source=test", "/app/connect/registry"],
    ["/app/connect/live", "/app/connect"],
    ["/app/settings/users", "/app/settings/users"],
    ["/app/settings/security", "/app/settings"],
    ["/app/projects", "/app/projects"],
    ["/app/projects/project-id?tab=handlinger", "/app/projects"],
    ["/app/projects/project-id?tab=medier", "/app/projects", "mobile-field"],
    ["/opgaver", "/opgaver", "mobile-field"],
  ])("marks only %s's intended menu item", async (path, expected, mode) => {
    vi.stubGlobal("scrollTo", vi.fn());
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const mobileField = mode === "mobile-field";
    user.myRole = mobileField ? "field" : "project_manager";
    const rootRoute = createRootRoute({
      component: mobileField ? MobileSidebarTrigger : AppSidebar,
    });
    const route = createRoute({ getParentRoute: () => rootRoute, path: "$" });
    const router = createRouter({
      routeTree: rootRoute.addChildren([route]),
      history: createMemoryHistory({ initialEntries: [path] }),
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        await router.load();
        root.render(<RouterProvider router={router} />);
      });
      if (mobileField) {
        await act(async () =>
          host.querySelector<HTMLButtonElement>('button[aria-label="Åbn menu"]')!.click(),
        );
      }
      const nav = document.querySelector('nav[aria-label="Hovedmenu"]')!;
      const active = nav.querySelectorAll('a[aria-current="page"]');
      const direct = Array.from(nav.querySelectorAll("a"))
        .filter((link) => !link.closest("details"))
        .map((link) => link.textContent);
      const primary = ["I dag", "Sager", "Ugeplan", "Kort og fotos", "Rapporter"];
      const shortcuts = ["Mine opgaver", "Funktionsoversigt", "Naturprojekter"];
      expect(direct).toEqual(mobileField ? [...shortcuts, ...primary] : [...primary, ...shortcuts]);
      expect(nav.querySelectorAll('a[href="/app/projects"]')).toHaveLength(1);
      expect(active).toHaveLength(1);
      expect(active[0].getAttribute("href")).toBe(expected);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
