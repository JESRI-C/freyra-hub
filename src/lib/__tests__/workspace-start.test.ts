import { describe, expect, it } from "vitest";
import { workspaceStart } from "../workspace-start";
import type { Organization } from "../auth";

const group = (role: string, ...roles: string[]): Organization => ({
  id: "org",
  name: "Prøvekommune",
  description: "",
  role,
  projects: roles.map((myRole, i) => ({
    id: String(i),
    name: "Sag " + i,
    status: "Aktiv",
    location: "",
    myRole,
  })),
});

describe("startside for den valgte organisation", () => {
  it("vælger organisation før arbejdsflade", () => {
    expect(workspaceStart(null)).toBe("/select");
  });
  it("åbner egne opgaver ved feltrolle uden lederrolle", () => {
    expect(workspaceStart(group("member", "field", "viewer"))).toBe("/opgaver");
  });
  it.each(["owner", "admin"])("bevarer overblik for %s med feltopgaver", (role) => {
    expect(workspaceStart(group(role, "field"))).toBe("/app/overview");
  });
  it.each(["project_manager", "admin"])("giver projektets %s overblik over flere sager", (role) => {
    expect(workspaceStart(group("member", "field", role))).toBe("/app/overview");
  });
  it("gætter ikke en feltrolle ud fra medlemskab alene", () => {
    expect(workspaceStart(group("member", "viewer"))).toBe("/app/overview");
  });
});
