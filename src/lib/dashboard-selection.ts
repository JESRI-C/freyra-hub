import { readManagerWorkOrderExport, WORK_ORDER_EXPORT_LIMIT } from "./manager-work-order-export";
import type { ManagerWorkOrderPage, ManagerWorkOrder } from "./manager-work-orders";

export async function dashboardSelection(
  load: Parameters<typeof readManagerWorkOrderExport>[0],
  scope: Parameters<typeof readManagerWorkOrderExport>[1],
  signal: AbortSignal,
) {
  let submitted: number | undefined;
  let previous = "";
  let projects: ManagerWorkOrderPage["projects"] = [];
  let assignees: ManagerWorkOrderPage["assignees"] = [];
  const jobs = await readManagerWorkOrderExport(async (input) => {
    const page = await load(input);
    signal.throwIfAborted();
    if (page.totals.matchingJobs > WORK_ORDER_EXPORT_LIMIT)
      throw new RangeError("Afgræns udvalget til højst 1.000 job.");
    const count = page.statusTotals.find(s => s.status === "submitted")?.count ?? 0;
    if (submitted !== undefined && count !== submitted) throw Error("Status ændret");
    submitted = count;
    projects = page.projects;
    assignees = page.assignees;
    for (const row of page.items) {
      if (row.organization_id !== scope.organizationId ||
          (scope.filters.projectId && row.project_id !== scope.filters.projectId) ||
          row.action_id <= previous) throw Error("Ugyldigt udvalg");
      previous = row.action_id;
    }
    return page;
  }, scope, signal);
  const review = jobs.filter(j => j.task_status === "submitted");
  if (review.length !== submitted) throw Error("Antal stemmer ikke");
  return { jobs, review, projects, assignees };
}

export function ordered(jobs: ManagerWorkOrder[], order: string) {
  return [...jobs].sort((a,b) =>
    (order === "Prioritet" ? Number(b.task_status === "submitted") - Number(a.task_status === "submitted")
      : order === "Jobnavn" ? a.title.localeCompare(b.title,"da",{numeric:true}) : 0)
    || (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31")
    || a.action_id.localeCompare(b.action_id));
}
