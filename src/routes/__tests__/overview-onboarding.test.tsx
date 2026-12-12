import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "../app.overview";

const { auth, dashboard } = vi.hoisted(() => ({
  auth: vi.fn(),
  dashboard: vi.fn<(props: { actorId: string; organizationId: string }) => null>(() => null),
}));
vi.mock("@/lib/auth", () => ({ useAuth: auth }));
vi.mock("@/components/project/ManagerDashboard", () => ({ ManagerDashboard: dashboard }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({}) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

const Overview = Route.options.component as ComponentType;

function render(role: string | undefined, changes = {}) {
  auth.mockReturnValue({
    user: { id: "actor" },
    currentOrg: { id: "org", name: "Prøvepark Nord", role, projects: [] },
    ...changes,
  });
  return renderToStaticMarkup(<Overview />);
}

beforeEach(() => {
  dashboard.mockClear();
});

describe("I dag uden synlige sager", () => {
  it.each(["owner", "admin", "editor"])("viser oprettelse og egne opgaver for %s", (role) => {
    const html = render(role);
    expect(html).toContain("Ingen sager at vise i Prøvepark Nord");
    expect(html).toContain("Opret sag");
    expect(html).toContain('href="/app/projects"');
    expect(html).toContain('href="/opgaver"');
    expect(html).not.toContain('role="alert"');
    expect(dashboard).not.toHaveBeenCalled();
  });

  it.each(["member", "viewer", undefined])("giver %s en vej til egne opgaver", (role) => {
    const html = render(role);
    expect(html).toContain("Bed en administrator");
    expect(html).toContain('href="/opgaver"');
    expect(html).not.toContain('href="/app/projects"');
    expect(html).not.toContain("Opret sag");
    expect(dashboard).not.toHaveBeenCalled();
  });

  it.each([
    [{ loading: true }, "status"],
    [{ refreshing: true }, "status"],
    [{ authError: "Fejl" }, "alert"],
  ] as const)("afventer afklaret adgang ved %j", (state, role) => {
    const html = render("owner", state);
    expect(html).toContain(`role="${role}"`);
    expect(html).not.toContain("Ingen sager");
    expect(html).not.toContain("Opret sag");
    expect(dashboard).not.toHaveBeenCalled();
  });

  it.each([{ projects: [{ id: "sag" }] }, {}])(
    "bevarer arbejdsoversigten uden bekræftet tom projektliste (%j)",
    (data) => {
      const html = render("owner", { currentOrg: { id: "org", ...data } });
      expect(html).not.toContain("Ingen sager");
      expect(dashboard).toHaveBeenCalledTimes(1);
      expect(dashboard.mock.calls[0]?.[0]).toEqual({ actorId: "actor", organizationId: "org" });
    },
  );
});
