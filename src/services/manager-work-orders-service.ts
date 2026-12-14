import {
  DashboardReceiptSchema,
  ManagerWorkOrderInputSchema,
  ManagerWorkOrderReceiptSchema,
  MANAGER_SELECTION_CHANGED_MESSAGE,
  type ManagerWorkOrderPage,
} from "@/lib/manager-work-orders";
import { parseWorkOrderInput, WorkOrderRequestError } from "@/lib/work-order-access";
import { checkActor, request, type WorkOrderRequestClient } from "./work-order-access-service";

/** The database authorizes every project with can_manage_project; no service key is used. */
export async function listManagedWorkOrders(
  client: WorkOrderRequestClient,
  actorId: string,
  raw: unknown,
): Promise<ManagerWorkOrderPage> {
  const input = parseWorkOrderInput(ManagerWorkOrderInputSchema, raw);
  checkActor(actorId, input.expectedActorId);
  let response: unknown;
  try {
    response = await request(
      client,
      input.order ? "list_dashboard_work_orders" : "list_manager_work_orders",
      {
        ...(input.order && { p_order: input.order }),
        p_organization_id: input.organizationId,
        p_project_id: input.filters.projectId,
        p_status: input.filters.status,
        p_assignment: input.filters.assignment,
        p_assignee_id: input.filters.assigneeId,
        p_search: input.filters.search,
        p_due_from: input.filters.dueFrom,
        p_due_through: input.filters.dueThrough,
        p_after_action_id: input.cursor,
        p_page_size: input.pageSize,
        p_selection_token: input.selectionToken,
      },
    );
  } catch (error) {
    if (error instanceof WorkOrderRequestError && error.code === "conflict")
      error.message = MANAGER_SELECTION_CHANGED_MESSAGE;
    throw error;
  }
  const dashboard = input.order ? DashboardReceiptSchema.safeParse(response) : null;
  const parsed = dashboard ?? ManagerWorkOrderReceiptSchema.safeParse(response);
  if (!parsed.success) throw new WorkOrderRequestError("unavailable");
  const page = parsed.data;
  if (page.organization_id !== input.organizationId || page.user_id !== actorId)
    throw new WorkOrderRequestError("access");
  const snapshot = dashboard?.success ? dashboard.data : undefined;
  if (
    snapshot &&
    (snapshot.order !== input.order ||
      snapshot.after !== input.cursor ||
      (snapshot.offset === 0) !== (input.cursor === null) ||
      (input.cursor !== null && snapshot.offset >= page.totals.matchingJobs) ||
      page.items.length !==
        Math.min(input.pageSize + 1, page.totals.matchingJobs - snapshot.offset))
  )
    throw new WorkOrderRequestError("unavailable");
  if (input.selectionToken !== null && page.selectionToken !== input.selectionToken) {
    const error = new WorkOrderRequestError("conflict");
    error.message = MANAGER_SELECTION_CHANGED_MESSAGE;
    throw error;
  }
  if (
    page.totals.mappedJobs + page.totals.unmappedJobs !== page.totals.matchingJobs ||
    page.totals.positions < page.totals.mappedJobs ||
    page.items.length > page.totals.matchingJobs ||
    page.waitingJobs > page.totals.matchingJobs ||
    Object.values(page.laneTotals).reduce((sum, value) => sum + value, 0) !==
      page.totals.matchingJobs ||
    page.statusTotals.reduce((sum, value) => sum + value.count, 0) !== page.totals.matchingJobs ||
    new Set(page.statusTotals.map((value) => value.status)).size !== page.statusTotals.length
  )
    throw new WorkOrderRequestError("unavailable");
  const projectIds = new Set(page.projects.map((project) => project.id));
  if (
    projectIds.size !== page.projects.length ||
    new Set(page.assignees.map((person) => person.id)).size !== page.assignees.length ||
    page.items.length > input.pageSize + 1
  )
    throw new WorkOrderRequestError("unavailable");
  let last = input.cursor;
  const seen = new Set([input.cursor]);
  for (const row of page.items) {
    if (
      row.organization_id !== input.organizationId ||
      !projectIds.has(row.project_id) ||
      (input.filters.projectId !== null && row.project_id !== input.filters.projectId)
    )
      throw new WorkOrderRequestError("access");
    if (seen.has(row.action_id) || (!input.order && last !== null && row.action_id <= last))
      throw new WorkOrderRequestError("unavailable");
    seen.add(row.action_id);
    last = row.action_id;
  }
  const items = page.items.slice(0, input.pageSize);
  return {
    ...(snapshot && { basisToken: snapshot.basisToken }),
    items,
    projects: page.projects,
    assignees: page.assignees,
    nextCursor: page.items.length > input.pageSize ? items.at(-1)!.action_id : null,
    totals: page.totals,
    statusTotals: page.statusTotals,
    waitingJobs: page.waitingJobs,
    laneTotals: page.laneTotals,
    selectionToken: page.selectionToken,
  };
}
