export const scheduleDate = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "medium",
  timeZone: "UTC",
});
export function scheduleLabel(plan?: {
  start: string | null;
  end: string | null;
  visitTime?: { start: string; end: string } | null;
}) {
  if (!plan?.start) return "Ingen planlagt dato";
  const start = scheduleDate.format(new Date(plan.start));
  if (plan.visitTime && plan.end) {
    const end = plan.end === plan.start ? "" : scheduleDate.format(new Date(plan.end)) + " ";
    return start + " kl. " + plan.visitTime.start + " – " + end + plan.visitTime.end;
  }
  return plan.end && plan.end !== plan.start
    ? start + " – " + scheduleDate.format(new Date(plan.end))
    : start;
}
