import { z } from "zod";
import { CalendarDate } from "./action-execution";
import { WorkOrderEstimatedHoursSchema } from "./work-order-plan";
import { WorkOrderScopeSchema, type WorkOrderScope } from "./work-order-access";

const count = z.number().int().nonnegative().safe();
const timestamp = z.string().datetime({ offset: true }).nullable();
const units = { stk: "stk.", kg: "kg", l: "l", m: "m", m2: "m²", m3: "m³" };
const equipment = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1),
    start: CalendarDate,
    end: CalendarDate,
    status: z.enum(["reserved", "checked_out", "returned"]),
    cancelled: z.boolean(),
    out: timestamp,
    returned: timestamp,
  })
  .refine(
    (row) =>
      row.end >= row.start &&
      (row.status === "reserved") === (row.out === null) &&
      (row.status === "returned") === (row.returned !== null) &&
      (!row.out || !row.returned || Date.parse(row.out) <= Date.parse(row.returned)),
  );
const usage = WorkOrderScopeSchema.extend({
  title: z.string().trim().min(1),
  estimatedHours: WorkOrderEstimatedHoursSchema.nullable(),
  time: z.object({ approved: count, pending: count, rejected: count, breaks: count }),
  materials: z.array(
    z.object({
      material: z.string().trim().min(1),
      unit: z.enum(["stk", "kg", "l", "m", "m2", "m3"]),
      milli: count,
    }),
  ),
  equipment: z.array(equipment),
});
export type WorkOrderUsage = z.infer<typeof usage>;
export function parseWorkOrderUsage(data: unknown, scope: WorkOrderScope) {
  const result = usage.parse(data);
  if (
    result.actionId !== scope.actionId ||
    result.organizationId !== scope.organizationId ||
    result.projectId !== scope.projectId
  )
    throw new Error("Udtrækket tilhører en anden opgave.");
  return result;
}
const format = new Intl.NumberFormat("da-DK", { useGrouping: false, maximumFractionDigits: 3 });
export function usageMinutes(data: WorkOrderUsage) {
  const actual = data.time.approved + data.time.pending;
  // Plan has at most two decimals of hours. Round only once, to hundredths of a minute.
  const planned = data.estimatedHours === null ? null : Math.round(data.estimatedHours * 100) * 60;
  return {
    actual,
    planned: planned === null ? null : planned / 100,
    difference: planned === null ? null : (actual * 100 - planned) / 100,
  };
}
const status = { reserved: "Reserveret", checked_out: "Udleveret", returned: "Afleveret" };
export function equipmentStatus(row: WorkOrderUsage["equipment"][number]) {
  return row.cancelled
    ? row.status === "reserved"
      ? "Aflyst"
      : "Aflyst · " + status[row.status]
    : status[row.status];
}
export function usageQuantity(row: WorkOrderUsage["materials"][number]) {
  return format.format(row.milli / 1000) + " " + units[row.unit];
}
export const usageColumns = [
  "Sag",
  "Job",
  "Titel",
  "Type",
  "Post",
  "Enhed",
  "Planlagt",
  "Faktisk",
  "Afvigelse",
  "Status",
  "Godkendt",
  "Afventer",
  "Afvist",
  "Pause",
  "Reservation",
  "Udleveret",
  "Afleveret",
];
function singleLine(value: string) {
  // Keep arbitrary titles on one spreadsheet line. buildCsv escapes formula prefixes and quotes.
  return value.replace(/[\r\n\t]/g, " ").trim();
}
export function usageRows(data: WorkOrderUsage): Record<string, unknown>[] {
  const common = { Sag: data.projectId, Job: data.actionId, Titel: singleLine(data.title) };
  const { planned, actual, difference } = usageMinutes(data);
  return [
    {
      ...common,
      Type: "Tid",
      Post: "Arbejdstid efter pause",
      Enhed: "min",
      Planlagt: planned === null ? "Ikke angivet" : format.format(planned),
      Faktisk: actual,
      Afvigelse: difference === null ? "" : format.format(Math.abs(difference)),
      Status:
        difference === null
          ? "Uden estimat"
          : difference === 0
            ? "Som planlagt"
            : difference > 0
              ? "Over estimat"
              : "Under estimat",
      Godkendt: data.time.approved,
      Afventer: data.time.pending,
      Afvist: data.time.rejected,
      Pause: data.time.breaks,
    },
    ...data.materials.map((row) => ({
      ...common,
      Type: "Materiale",
      Post: singleLine(row.material),
      Enhed: units[row.unit],
      Planlagt: "Ikke angivet",
      Faktisk: format.format(row.milli / 1000),
    })),
    ...data.equipment.map((row) => ({
      ...common,
      Type: "Udstyr",
      Post: singleLine(row.name),
      Planlagt: row.start + " – " + row.end,
      Status: equipmentStatus(row),
      Reservation: row.id,
      Udleveret: row.out,
      Afleveret: row.returned,
    })),
  ];
}
