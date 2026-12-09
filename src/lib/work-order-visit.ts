import { z } from "zod";
import { CalendarDate } from "./action-execution";
import { WorkOrderActionIdSchema, WorkOrderScopeSchema } from "./work-order-access";

const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Angiv tiden som tt:mm.");
export const VisitTimeSchema = z.object({ start: clockTime, end: clockTime }).strict();
export type VisitTime = z.infer<typeof VisitTimeSchema>;

const visit = WorkOrderScopeSchema.extend({
  expectedActorId: z.string().uuid(),
  personId: z.string().uuid(),
  startDay: CalendarDate,
  endDay: CalendarDate,
  visitTime: VisitTimeSchema.nullable(),
});
function validWindow(value: z.infer<typeof visit>) {
  return (
    value.endDay > value.startDay ||
    (value.endDay === value.startDay &&
      (!value.visitTime || value.visitTime.start < value.visitTime.end))
  );
}
const invalidWindow = "Besøgets slutning skal ligge efter starten.";
export const CheckVisitSchema = visit.refine(validWindow, invalidWindow);
export const ScheduleVisitSchema = visit
  .extend({
    planId: z.string().uuid(),
    assignmentId: z.string().uuid().nullable(),
    reason: z.string().trim().min(1).max(2000),
    seenPlanIds: z.array(z.string().uuid()),
    requestId: z.string().uuid(),
  })
  .refine(validWindow, invalidWindow);

export const VisitConflictSchema = z.object({
  action_id: WorkOrderActionIdSchema,
  plan_id: z.string().uuid(),
  title: z.string(),
  project_name: z.string(),
  start_day: CalendarDate,
  end_day: CalendarDate,
  visit_time: VisitTimeSchema.nullable(),
  exact: z.boolean(),
});
