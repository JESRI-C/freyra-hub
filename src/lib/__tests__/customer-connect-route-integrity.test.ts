// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  demo: false,
  pathname: "/app/connect/integrations",
  projectId: "project-a" as string | null,
  userId: "user",
  orgId: "org-a",
  projectError: false,
  retry: vi.fn(),
  setProject: vi.fn(),
  mountCount: 0,
  analyze: vi.fn(),
  alerts: [] as Array<Record<string, unknown>>,
  alertError: false,
  loaded: true,
  authorizedProjects: ["project-a"],
  refreshing: false,
  analysis: {
    result: null as unknown,
    summary: null as unknown,
    stepsFailed: [] as string[],
    durationS: 1,
    error: null,
  },
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    orgId: state.orgId,
    user: { id: state.userId },
    refreshing: state.refreshing,
    currentOrg: {
      id: state.orgId,
      name: "Testorganisation",
      role: "viewer",
      projects: state.authorizedProjects.map((id) => ({ id })),
    },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string } }) => unknown;
  }) => select({ location: { pathname: state.pathname } }),
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children: React.ReactNode }) => React.createElement("a", null, children),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: string[] }) => {
    if (options.queryKey[0] === "project-workspace") return { data: undefined, isPending: false };
    if (options.queryKey[0] === "monitoring-alerts")
      return {
        data: state.alerts,
        isSuccess: state.loaded,
        isError: state.alertError,
        isLoading: !state.loaded,
        refetch: vi.fn(),
      };
    if (options.queryKey[0] === "projects")
      return {
        data: [
          {
            id: "project-b",
            name: "Engen",
            slug: "skallebaek-biodiversity-pilot",
            organization_id: state.orgId,
            status: "active",
            geometry_centroid_lat: 54,
            geometry_centroid_lng: 10,
          },
          {
            id: "project-a",
            name: "Prøvepark Nord",
            organization_id: state.orgId,
            status: "Aktiv",
            slug: "pilot",
            geometry_centroid_lat: 55,
            geometry_centroid_lng: 9,
          },
          {
            id: "wrong-org",
            name: "Anden organisation",
            organization_id: "org-c",
            status: "active",
          },
        ],
        isLoading: !state.loaded,
        isSuccess: state.loaded && !state.projectError,
        isError: state.projectError,
        refetch: state.retry,
      };
    return { data: [], isSuccess: true, isError: false, isLoading: false, refetch: vi.fn() };
  },
}));
vi.mock("@/lib/connect-context", () => ({
  useConnectContext: () => ({ projectId: state.projectId, setProject: state.setProject }),
}));
vi.mock("@/lib/data-mode", () => ({
  get isDemoDataEnabled() {
    return state.demo;
  },
  requireCustomerDatabase: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: null, isSupabaseConfigured: false }));
vi.mock("@/components/monitoring/RuleDrawer", () => ({ RuleDrawer: () => null }));
vi.mock("@/components/connect/Primitives", () => ({
  ConnectionHealthCard: ({ label, value }: { label: string; value: string }) =>
    React.createElement("div", { "data-kpi": label }, value),
  Section: ({ children, title }: { children: React.ReactNode; title: string }) =>
    React.createElement("section", null, title, children),
  Drawer: () => null,
  SeverityBadge: ({ severity }: { severity: string }) =>
    React.createElement("span", null, severity),
  Chip: ({ children }: { children: React.ReactNode }) =>
    React.createElement("span", null, children),
}));
vi.mock("@/components/ui-bits", () => ({
  Card: ({ children, role }: { children: React.ReactNode; role?: string }) =>
    React.createElement("div", { role }, children),
  CardHeader: () => null,
  PageHeader: () => null,
  Pill: ({ children }: { children: React.ReactNode }) =>
    React.createElement("span", null, children),
  Bars: () => React.createElement("div", null, "DEMO_WEEK_CHART"),
}));
vi.mock("@/hooks/useMapEditor", () => ({
  useMapEditor: () => ({ zones: [], sensors: [], coverage: {}, setDrawMode: vi.fn() }),
}));
vi.mock("@/hooks/useNdvi", () => ({ useNdvi: () => ({ ndvi: null }) }));
vi.mock("@/hooks/useFullAnalysis", () => ({
  useFullAnalysis: (project: { id: string }) => {
    state.analyze(project.id);
    return { ...state.analysis, run: vi.fn(), isRunning: false };
  },
}));
vi.mock("@/components/maps/MapEditorMap", () => ({
  MapEditorMap: ({ projectId }: { projectId: string }) => {
    const [instance] = React.useState(() => ++state.mountCount);
    return React.createElement("div", { "data-map": projectId, "data-instance": instance });
  },
}));
vi.mock("@/components/nature/SpeciesIdentifier", () => ({ SpeciesIdentifier: () => null }));
vi.mock("@/components/ui/switch", () => ({ Switch: () => null }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: () => null,
  DialogContent: () => null,
  DialogHeader: () => null,
  DialogTitle: () => null,
  DialogFooter: () => null,
}));

import { Route as AlertRoute } from "@/routes/app.connect.alerts";
import { Route as MapRoute } from "@/routes/app.connect.map";
import { Route as IntegrationRoute } from "@/routes/app.connect.integrations";
import { Route as LiveRoute } from "@/routes/app.connect.live";
import { Route as ProjectSettingsRoute } from "@/routes/app.settings.projects";

function renderRoute(route: { options: { component?: unknown } }): string {
  return renderToStaticMarkup(React.createElement(route.options.component as React.ComponentType));
}

describe("customer source availability", () => {
  it("does not present example integration owners and activity as active connections", () => {
    state.projectId = null;
    const html = renderRoute(IntegrationRoute);
    expect(html).toContain("Vælg en sag");
    expect(html).not.toContain("12.4k");
    expect(html).not.toContain("Mikkel Holm");
  });
  it("does not present fixed example observations as a real live feed", () => {
    state.pathname = "/app/connect/live";
    state.projectId = null;
    const html = renderRoute(LiveRoute);
    expect(html).toContain("Vælg en sag");
    expect(html).not.toContain("1.284");
    expect(html).not.toContain("91%");
  });
  it.each([
    [LiveRoute, "/app/connect/live", "Målinger og indikatorer"],
    [ProjectSettingsRoute, "/app/settings/projects", "Projektopsætning"],
  ])("uses the destination's title when a workspace is reused", (route, path, title) => {
    state.pathname = path;
    state.projectId = null;
    expect(renderRoute(route)).toContain(title);
  });
});

function alert(overrides: Record<string, unknown> = {}) {
  return {
    id: "alert-a",
    title: "Reel alarm",
    severity: "critical",
    status: "active",
    project_id: "project-a",
    alert_type: "threshold",
    source_type: "sensor",
    triggered_at: "2026-10-13T08:00:00Z",
    updated_at: "2026-10-13T09:00:00Z",
    acknowledged_at: null,
    assigned_to: null,
    message: "Kontrollér måleren",
    __live: true,
    ...overrides,
  };
}

beforeEach(() => {
  state.pathname = "/app/connect/integrations";
  state.demo = false;
  state.projectId = "project-a";
  state.userId = "user";
  state.orgId = "org-a";
  state.projectError = false;
  state.setProject.mockClear();
  state.retry.mockClear();
  state.analyze.mockClear();
  state.mountCount = 0;
  state.alerts = [];
  state.alertError = false;
  state.loaded = true;
  state.authorizedProjects = ["project-a"];
  state.refreshing = false;
  state.analysis = { result: null, summary: null, stepsFailed: [], durationS: 1, error: null };
});

describe("customer alert dashboard", () => {
  it("renders real counts from loaded alerts and excludes resolved rows from active severity counts", () => {
    state.alerts = [
      alert(),
      alert({
        id: "alert-b",
        severity: "warning",
        status: "acknowledged",
        acknowledged_at: "2026-10-13T09:00:00Z",
      }),
      alert({ id: "alert-c", severity: "low", status: "resolved" }),
    ];
    const html = renderRoute(AlertRoute);
    expect(html).toContain('data-kpi="Aktive alerts">2');
    expect(html).toContain('data-kpi="Kritiske">1');
    expect(html).toContain('data-kpi="Medium">1');
    expect(html).toContain('data-kpi="Lav">0');
    expect(html).toContain('data-kpi="Løst (hentede)">1');
    expect(html).toContain('data-kpi="Ø tid til bekræftelse">1 t');
    expect(html).toContain("senest hentede 3 alarmer (højst 100)");
    expect(html).not.toContain("DEMO_WEEK_CHART");
    expect(html).not.toContain("Operationelle anbefalinger");
  });

  it("keeps an actual empty result empty without supplying 17 demo alarms", () => {
    const html = renderRoute(AlertRoute);
    expect(html).toContain('data-kpi="Aktive alerts">0');
    expect(html).toContain("Ingen alarmer i dette filter.");
    expect(html).not.toContain("Low battery");
    expect(html).not.toContain("Operationelle anbefalinger");
  });

  it("shows unknown KPI and an explicit backend error rather than stale alarms or an empty-success claim", () => {
    state.alertError = true;
    state.alerts = [alert()];
    const html = renderRoute(AlertRoute);
    expect(html).toContain('data-kpi="Aktive alerts">—');
    expect(html).toContain("Alarmer kunne ikke hentes.");
    expect(html).not.toContain("Reel alarm");
    expect(html).not.toContain("Ingen alarmer i dette filter.");
  });

  it("does not report zero alarms while waiting for the first query", () => {
    state.loaded = false;
    const html = renderRoute(AlertRoute);
    expect(html).toContain('data-kpi="Aktive alerts">—');
    expect(html).toContain("Henter alarmer…");
    expect(html).not.toContain("Ingen alarmer i dette filter.");
  });

  it("asks for a project and keeps counts unknown when no project is selected", () => {
    state.projectId = null;
    const html = renderRoute(AlertRoute);
    expect(html).toContain("Vælg et projekt for at se dets alarmer.");
    expect(html).toContain('data-kpi="Aktive alerts">—');
  });

  it("limits fixed chart and recommendations to explicit demo", () => {
    state.demo = true;
    const html = renderRoute(AlertRoute);
    expect(html).not.toContain("Demovisning med eksempelalarmer.");
    expect(html).not.toContain("DEMO_WEEK_CHART");
    expect(html).not.toContain("Operationelle anbefalinger");
  });
});

describe("map organization scope", () => {
  it("uses the project from Connect even when Engen is first and has the legacy pilot slug", () => {
    state.authorizedProjects = ["project-a", "project-b", "wrong-org"];
    const html = renderRoute(MapRoute);
    expect(html).toContain("Engen");
    expect(html).toContain("Prøvepark Nord");
    expect(html).not.toContain("Anden organisation");
    expect(html).toContain('data-map="project-a"');
    expect(state.analyze).toHaveBeenCalledWith("project-a");
    expect(state.analyze).not.toHaveBeenCalledWith("project-b");
  });
  it.each([null, "unknown", "project-b", "wrong-org"])(
    "never opens another map or analysis for %s",
    (id) => {
      state.projectId = id;
      state.authorizedProjects = ["project-a", "wrong-org"];
      const html = renderRoute(MapRoute);
      expect(html).toContain("Vælg projekt");
      expect(html).not.toContain("data-map=");
      expect(html).not.toContain("Engen");
      expect(html).not.toContain("Anden organisation");
      if (id) expect(html).toContain("ikke tilgængeligt");
      expect(state.analyze).not.toHaveBeenCalled();
      expect(state.setProject).not.toHaveBeenCalled();
    },
  );
  it("does not display cached projects while loading, on a read error or with no membership", () => {
    state.loaded = false;
    expect(renderRoute(MapRoute)).toContain("Indlæser projekter");
    state.loaded = true;
    state.projectError = true;
    const html = renderRoute(MapRoute);
    expect(html).toContain("Projekterne kunne ikke hentes");
    expect(html).toContain("Prøv igen");
    expect(html).not.toContain("Prøvepark Nord");
    state.projectError = false;
    state.projectId = null;
    state.authorizedProjects = [];
    expect(renderRoute(MapRoute)).toContain("ingen tilgængelige projekter");
    expect(state.analyze).not.toHaveBeenCalled();
  });
  it("shares the selection with Connect, resets the editor on identity changes and retries errors", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const draw = () =>
      act(async () =>
        root.render(React.createElement(MapRoute.options.component as React.ComponentType)),
      );
    const instance = () => host.querySelector("[data-map]")?.getAttribute("data-instance");
    try {
      state.authorizedProjects = ["project-a", "project-b"];
      await draw();
      const select = host.querySelector("select")!;
      expect(select.value).toBe("project-a");
      await act(async () => {
        select.value = "project-b";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(state.setProject).toHaveBeenCalledExactlyOnceWith("project-b");
      expect(host.querySelector("[data-map]")?.getAttribute("data-map")).toBe("project-a");
      const first = instance();
      state.projectId = "project-b";
      await draw();
      expect(host.querySelector("[data-map]")?.getAttribute("data-map")).toBe("project-b");
      expect(instance()).not.toBe(first);
      const second = instance();
      state.userId = "other";
      await draw();
      expect(instance()).not.toBe(second);
      const third = instance();
      state.orgId = "org-b";
      await draw();
      expect(instance()).not.toBe(third);
      state.projectError = true;
      await draw();
      expect(instance()).toBeUndefined();
      await act(async () => host.querySelector("button")!.click());
      expect(state.retry).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });
  it("omits cached cases outside the current membership and during refresh", () => {
    expect(renderRoute(MapRoute)).toContain('<option value="project-a"');
    state.authorizedProjects = [];
    expect(renderRoute(MapRoute)).not.toContain('<option value="project-a"');
    state.authorizedProjects = ["project-a"];
    state.refreshing = true;
    expect(renderRoute(MapRoute)).not.toContain('<option value="project-a"');
  });
});
describe("map analysis persistence feedback", () => {
  it("does not call an unsaved NDVI sample a saved analysis", () => {
    state.analysis.result = {
      ndvi: { savedToDb: false },
      biodiversity: null,
      carbon: null,
      water: null,
    };
    state.analysis.summary = {};
    const html = renderRoute(MapRoute);
    expect(html).toContain("ingen analyseresultater gemt");
    expect(html).not.toContain("resultat gemt i databasen");
  });

  it("states only the number of results actually persisted", () => {
    state.analysis.result = {
      ndvi: { savedToDb: false },
      biodiversity: { savedToDb: true },
      carbon: { savedToDb: true },
      water: null,
    };
    state.analysis.summary = {};
    expect(renderRoute(MapRoute)).toContain("2 resultater gemt i databasen");
  });
});
