import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isMunicipalRoute, MUNICIPAL_PROJECT_TABS } from "../demo-mode";

const navigationState = vi.hoisted(() => ({ path: "/app/projects" }));
vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string; search: object } }) => unknown;
  }) => select({ location: { pathname: navigationState.path, search: {} } }),
  Link: ({
    children,
    to,
    search,
    activeOptions: _activeOptions,
    ...props
  }: {
    children?: ReactNode;
    to: string;
    search?: Record<string, string>;
    activeOptions?: unknown;
  }) =>
    createElement(
      "a",
      { href: search ? `${to}?${new URLSearchParams(search)}` : to, ...props },
      children,
    ),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    currentOrg: { name: "Haderslev Kommune" },
    currentProject: { name: "Bykær Bæk" },
  }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  navigationState.path = "/app/projects";
});

describe("kommunens arbejdsflade", () => {
  it.each([
    ["/app/connect/map", "/app/connect/map"],
    ["/app/connect/registry", "/app/connect/registry"],
    ["/app/connect/live", "/app/connect"],
    ["/app/settings/users", "/app/settings/users"],
    ["/app/settings/security", "/app/settings"],
    ["/app/projects/project-id", "/app/projects"],
  ])("marks exactly one main menu entry for %s", async (path, expected) => {
    navigationState.path = path;
    const { AppSidebar } = await import("@/components/AppSidebar");
    const html = renderToStaticMarkup(createElement(AppSidebar));
    const navigation = html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const active = [...navigation.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)];
    expect(active).toHaveLength(1);
    expect(active[0][0]).toContain(`href="${expected}"`);
  });
  it.each([
    "/app/projects",
    "/app/projects/",
    "/app/projects/bykaer",
    "/app/projects/bykaer/",
    "/app/projects/geometry/bykaer",
    "/app/projects/geometry/bykaer/",
    "/app/lavbund/id/kort",
    "/app/lavbund/10000000-0000-4000-8000-000000000001/kort/",
  ])("viser %s", (path) => {
    expect(isMunicipalRoute(path)).toBe(true);
  });
  it.each([
    "/app/credits",
    "/app/impact",
    "/app/public-impact",
    "/app/decisions",
    "/app/connect",
    "/app/connect/map",
    "/app/connect/registry",
    "/app/connect/sensors",
    "/app/construction",
    "/app/system-test",
    "/app/overview",
    "/app/reports",
    "/app/reports/",
    "/app/reports/preview",
    "/app/reports/builder",
    "/app/reports/library",
    "/app/reports/templates",
    "/app/reports/readiness",
    "/app/reports/approval",
    "/app/reports/new",
    "/app/ledger",
    "/app/ledger/audit",
    "/app/ledger/sources",
    "/app/ledger/documents",
    "/app/ledger/metrics",
    "/app/ledger/co2",
    "/app/ledger/csrd",
    "/app/ledger/reporting",
    "/app/settings",
    "/app/settings/users",
    "/app/settings/access",
    "/app/settings/billing",
    "/app/settings/frameworks",
    "/app/settings/projects",
    "/app/settings/modules",
    "/app/settings/notifications",
    "/app/settings/security",
    "/app/lavbund",
    "/app/lavbund/id",
    "/app/lavbund/id/revisionsspor",
    "/app/lavbund/id/klima",
    "/app/lavbund/id/fosfor",
    "/app/lavbund/id/rapport",
    "/app/lavbund/id/kort/ekstra",
    "/app/projects/map/bykaer",
    "/app/projects/bykaer/settings",
    "/app/projects/bykaer/rapport",
    "/app/projects-extra",
    "/app/projects/bykaer?tab=impact",
    "/app/projects/bykaer%2Fsettings",
    "/app/projects/bykaer%5Csettings",
    "/app/projects/bykaer\\settings",
    "/app/projects/bykaer#prototype",
    "https://example.test/app/projects",
  ])("skjuler også direkte navigation til %s", (path) => {
    expect(isMunicipalRoute(path)).toBe(false);
  });
  it("viser kun de leverbare projektfaner", () => {
    expect([...MUNICIPAL_PROJECT_TABS]).toEqual([
      "arbejde",
      "rapporter",
      "grundlag",
      "audit",
      "roller",
    ]);
  });
  it("viser hele dashboardmenuen uanset historiske flag og bevarer arbejdspladsvalg", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_DEMO_MODE", "true");
    const { AppSidebar } = await import("@/components/AppSidebar");
    const html = renderToStaticMarkup(createElement(AppSidebar));
    const navigation = html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const links = [...navigation.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    expect(links.sort()).toEqual(
      [
        "/app/overview",
        "/app/program",
        "/app/program?visning=skyhost",
        "/app/work-orders",
        "/app/work-orders?view=planning",
        "/app/work-orders?view=customers",
        "/app/work-orders?view=map",
        "/opgaver",
        "/app/projects",
        "/app/reports",
        "/app/connect/map",
        "/app/construction",
        "/app/connect",
        "/app/lavbund",
        "/app/decisions",
        "/app/ledger",
        "/app/sources",
        "/app/connect/registry",
        "/app/impact",
        "/app/public-impact",
        "/app/settings",
        "/app/settings/users",
        "/app/system-test",
      ].sort(),
    );
    expect(navigation).toContain("Projektstyring");
    expect(navigation).toContain("Funktionsoversigt");
    expect(navigation).toContain("Byggeprojekter");
    expect(navigation).toContain("Sager og arbejdsordrer");
    expect(navigation).toContain('href="/opgaver"');
    expect(navigation).toContain("Mine opgaver");
    expect(navigation).toContain('href="/app/overview"');
    expect(navigation).toContain('href="/app/projects"');
    expect(navigation).toContain("Naturprojekter");
    expect(navigation).toContain("Kilder");
    expect(navigation).toContain("Rapporter");
    expect(html).toContain("Indstillinger");
    expect(html).toContain('href="/app/impact"');
    expect(html).toContain('href="/app/connect"');
    expect(html).toContain('href="/app/lavbund"');
    expect(html).toContain('href="/select"');
  });
});
