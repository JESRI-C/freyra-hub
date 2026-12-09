import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  checkActor,
  workOrderRpcFailure,
  type WorkOrderRequestClient,
} from "@/services/work-order-access-service";
import { parseWorkOrderInput } from "./work-order-access";
import { CheckVisitSchema, ScheduleVisitSchema, VisitConflictSchema } from "./work-order-visit";

function visitArgs(data: z.infer<typeof CheckVisitSchema>) {
  return {
    p_organization_id: data.organizationId,
    p_project_id: data.projectId,
    p_action_id: data.actionId,
    p_person_id: data.personId,
    p_start_day: data.startDay,
    p_end_day: data.endDay,
    p_visit_time: data.visitTime,
  };
}
export const checkWorkOrderVisit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => parseWorkOrderInput(CheckVisitSchema, raw))
  .handler(async ({ data, context }) => {
    checkActor(context.userId, data.expectedActorId);
    const client = context.supabase as unknown as WorkOrderRequestClient;
    const result = await client.rpc("work_order_visit_conflicts", visitArgs(data));
    if (result.error) workOrderRpcFailure(result.error);
    return z.array(VisitConflictSchema).parse(result.data);
  });

export const scheduleWorkOrderVisit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => parseWorkOrderInput(ScheduleVisitSchema, raw))
  .handler(async ({ data, context }) => {
    checkActor(context.userId, data.expectedActorId);
    const client = context.supabase as unknown as WorkOrderRequestClient;
    const result = await client.rpc("schedule_work_order_visit", {
      ...visitArgs(data),
      p_plan_id: data.planId,
      p_assignment_id: data.assignmentId,
      p_reason: data.reason,
      p_seen_plan_ids: data.seenPlanIds,
      p_request_id: data.requestId,
    });
    if (result.error) workOrderRpcFailure(result.error);
    return z.string().uuid().parse(result.data);
  });
