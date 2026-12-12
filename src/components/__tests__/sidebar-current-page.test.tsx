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
import { AppSidebar } from "../AppSidebar";
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ currentOrg: { name: "Testorganisation" }, currentProject: null }),
}));

describe("current main menu item through the real router", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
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
    ["/app/projects/project-id?tab=handlinger", "/app/projects"],
  ])("marks only %s's intended menu item", async (path, expected) => {
    vi.stubGlobal("scrollTo", vi.fn());
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const rootRoute = createRootRoute({ component: AppSidebar });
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
      const active = host.querySelectorAll('nav[aria-label="Hovedmenu"] a[aria-current="page"]');
      const links = Array.from(host.querySelectorAll('nav[aria-label="Hovedmenu"] a'));
      expect(links.slice(0, 7).map((a) => a.textContent)).toEqual([
        "I dag",
        "Sager",
        "Ugeplan",
        "Kort og fotos",
        "Rapporter",
        "Mine opgaver",
        "Funktionsoversigt",
      ]);
      expect(active).toHaveLength(1);
      expect(active[0].getAttribute("href")).toBe(expected);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
