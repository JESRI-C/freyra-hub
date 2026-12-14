import type { Organization } from "./auth";

// A preferred starting page only. The destination still authorizes each request.
export function workspaceStart(org: Organization | null) {
  if (!org) return "/select";
  if (
    org.role === "owner" ||
    org.role === "admin" ||
    org.projects?.some((p) => p.myRole === "admin" || p.myRole === "project_manager")
  )
    return "/app/overview";
  return org.projects?.some((p) => p.myRole === "field") ? "/opgaver" : "/app/overview";
}
