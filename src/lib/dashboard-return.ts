import { z } from "zod";
import { ManagerWorkOrderFiltersSchema } from "./manager-work-orders";

// Keep one view per tab. Results and selection tokens must always come from a fresh request.
const storageKey = "gofreyra-dashboard/v1";
const maxAge = 8 * 60 * 60 * 1000;
const maxRestoredRows = 1000;
const anchorSchema = z
  .object({
    id: z
      .string()
      .regex(
        /^dashboard-(?:(?:job|open)-[0-9a-f-]{36}|planning|customers|map|projects|reports|tasks|project|assignee|search|order|status|more|refresh|tile-[a-z]+)$/i,
      ),
    index: z
      .number()
      .int()
      .min(-1)
      .max(maxRestoredRows - 1),
    top: z.number().finite(),
  })
  .strict();
const viewSchema = z
  .object({
    actorId: z.string().uuid(),
    organizationId: z.string().uuid(),
    filters: ManagerWorkOrderFiltersSchema,
    order: z.enum(["priority", "deadline", "title"]),
    term: z.string().max(200),
    limit: z.number().int().min(8).max(maxRestoredRows),
    anchor: anchorSchema.nullable(),
    scroll: z.number().finite().nonnegative(),
    savedAt: z.number().int(),
  })
  .strict();

export type DashboardView = Omit<z.infer<typeof viewSchema>, "savedAt">;

export function clearDashboardReturn() {
  try {
    sessionStorage.removeItem(storageKey);
    window.dispatchEvent(new Event("gofreyra-dashboard-change"));
  } catch {
    // Storage may be disabled in this browser.
  }
}

export function readDashboardProject(actorId: string, organizationId: string): string | null {
  return readDashboardReturn(actorId, organizationId)?.filters.projectId ?? null;
}

export function readDashboardReturn(actorId: string, organizationId: string): DashboardView | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw || raw.length > 5000) return null;
    const view = viewSchema.parse(JSON.parse(raw));
    const age = Date.now() - view.savedAt;
    if (
      view.actorId === actorId &&
      view.organizationId === organizationId &&
      age >= 0 &&
      age < maxAge
    )
      return view;
  } catch {
    // A malformed or unavailable snapshot must not prevent the user opening the dashboard.
  }
  return null;
}

export function saveDashboardReturn(view: DashboardView) {
  try {
    // Bound the number of automatic page requests, even for an unusually deep manual visit.
    const snapshot = {
      ...view,
      limit: Math.min(view.limit, maxRestoredRows),
      anchor: view.anchor && view.anchor.index < maxRestoredRows ? view.anchor : null,
      savedAt: Date.now(),
    };
    sessionStorage.setItem(storageKey, JSON.stringify(snapshot));
    window.dispatchEvent(new Event("gofreyra-dashboard-change"));
  } catch {
    // The dashboard still works without session storage.
  }
}
