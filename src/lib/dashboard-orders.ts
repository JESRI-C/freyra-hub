import type {
  ManagerWorkOrder,
  ManagerWorkOrderFilters,
  ManagerWorkOrderPage,
} from "./manager-work-orders";
import { workOrderStatusDestination } from "./work-order-navigation";
import { workOrderStatusLabels } from "./work-order-lifecycle";

export type DashboardFilter = ManagerWorkOrderFilters["status"];
export const dashboardLabels = {
  ...workOrderStatusLabels,
  all: "Alle statusser",
  waiting: "Afventer",
  submitted: "Til gennemgang",
  untracked: "Uden jobstatus",
} satisfies Record<DashboardFilter, string>;

// These match the server's status filters, including waiting which can overlap a status.
export function dashboardCount(page: ManagerWorkOrderPage, filter: DashboardFilter) {
  if (filter === "all") return page.totals.matchingJobs;
  if (filter === "waiting") return page.waitingJobs;
  return page.statusTotals.find((item) => item.status === filter)?.count ?? 0;
}

export function matchesDashboardFilter(job: ManagerWorkOrder, filter: DashboardFilter) {
  if (filter === "waiting") return job.blocked || job.waiting_for_prerequisites;
  return filter === "all" || (job.task_status ?? "untracked") === filter;
}

export function dashboardDestination(job: ManagerWorkOrder) {
  const part = workOrderStatusDestination(job.task_status);
  return {
    slug: job.project_id,
    search: { tab: "handlinger", task: job.action_id, work: part?.view ?? "plan" },
    label: job.task_status === "submitted" ? "Gennemgå" : (part?.label ?? "Åbn job"),
  };
}

export function overdue(job: ManagerWorkOrder, today: string) {
  return (
    !!job.due_date &&
    job.due_date < today &&
    job.task_status !== "approved" &&
    job.task_status !== "cancelled" &&
    job.task_status !== "submitted" &&
    job.task_status !== "performed"
  );
}

function priority(job: ManagerWorkOrder, today: string) {
  if (job.task_status === "cancelled") return 7;
  if (job.task_status === "approved") return 6;
  if (job.task_status === "submitted") return 0;
  if (overdue(job, today)) return 1;
  if (job.blocked || job.waiting_for_prerequisites) return 2;
  if (job.task_status === "returned" || job.task_status === "reopened") return 3;
  if (job.task_status === "performed") return 4;
  return 5;
}

// Reference ordering for local fixtures. The live list is ranked by the database.
export function orderDashboardJobs(jobs: ManagerWorkOrder[], today: string) {
  return [...jobs].sort(
    (a, b) =>
      priority(a, today) - priority(b, today) ||
      (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31") ||
      a.action_id.localeCompare(b.action_id),
  );
}

// Only mutually exclusive lanes belong in the diagram.
export function dashboardDistribution({ laneTotals: t }: ManagerWorkOrderPage) {
  return [
    { label: "Godkendt", count: t.approved, color: "#20583f" },
    { label: "Afleveret", count: t.submitted, color: "#83b996" },
    { label: "I gang og udført", count: t.started + t.performed, color: "#547e93" },
    { label: "Afventer eller til rettelse", count: t.waiting + t.correction, color: "#dfa447" },
    {
      label: "Øvrige inkl. annullerede",
      count: t.open + t.untracked + t.cancelled,
      color: "#d8deda",
    },
  ];
}

export function dashboardAssignment(job: ManagerWorkOrder) {
  if (job.assignment_mode === "unassigned") return "Ikke tildelt";
  if (!job.assignment_is_current) return "Forny tildeling";
  if (job.assignment_mode === "pool" && !job.claimed_by) return "Ledig i pulje";
  const names = job.claimed_by ? [job.claimed_by_name] : job.candidate_names;
  return (
    names
      .map((n) => (!n?.trim() || /^[a-f0-9-]{36}$/i.test(n.trim()) ? "Navn mangler" : n.trim()))
      .join(", ") || "Navn mangler"
  );
}
