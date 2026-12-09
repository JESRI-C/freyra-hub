import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { ManagerWorkOrder } from "@/lib/manager-work-orders";
import { CheckVisitSchema } from "@/lib/work-order-visit";
import { checkWorkOrderVisit, scheduleWorkOrderVisit } from "@/lib/work-order-visit.functions";
import { scheduleLabel } from "@/lib/work-order-schedule-label";
import { useWorkOrderPeople } from "./useWorkOrderPeople";
import { MoreWorkOrderPeople } from "./MoreWorkOrderPeople";

const control = "mt-1 block min-h-11 w-full rounded-xl border bg-background px-3 py-2 text-base";
export function WorkOrderVisitPlanner({
  task,
  actorId,
  onSaved,
  onBusy,
}: {
  task: Pick<
    ManagerWorkOrder,
    | "action_id"
    | "project_id"
    | "organization_id"
    | "plan_version_id"
    | "assignment_id"
    | "planned_start"
    | "planned_end"
    | "visit_time"
    | "claimed_by"
    | "assignment_mode"
    | "candidate_user_ids"
  >;
  actorId: string;
  onSaved: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [from, setFrom] = useState(task.planned_start ?? "");
  const [through, setThrough] = useState(task.planned_end ?? task.planned_start ?? "");
  const [startTime, setStartTime] = useState(task.visit_time?.start ?? "");
  const [endTime, setEndTime] = useState(task.visit_time?.end ?? "");
  const [person, setPerson] = useState(
    task.claimed_by ?? (task.assignment_mode === "person" ? task.candidate_user_ids[0] : "") ?? "",
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const scope = { projectId: task.project_id, organizationId: task.organization_id };
  const people = useWorkOrderPeople(scope, actorId);
  const check = useServerFn(checkWorkOrderVisit);
  const save = useServerFn(scheduleWorkOrderVisit);
  const cache = useQueryClient();
  const input = {
    ...scope,
    expectedActorId: actorId,
    actionId: task.action_id,
    personId: person,
    startDay: from,
    endDay: through,
    visitTime: startTime || endTime ? { start: startTime, end: endTime } : null,
  };
  const valid = CheckVisitSchema.safeParse(input).success;
  const conflicts = useQuery({
    queryKey: ["work-order-visit-conflicts", input],
    queryFn: () => check({ data: input }),
    enabled: valid,
    retry: false,
  });
  const allowed = people.data?.some((row) => row.user_id === person && row.can_execute);
  async function submit() {
    if (
      inFlight.current ||
      !task.plan_version_id ||
      !valid ||
      !allowed ||
      !reason.trim() ||
      !conflicts.isSuccess ||
      conflicts.isFetching
    )
      return;
    inFlight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const payload = {
        ...input,
        planId: task.plan_version_id,
        assignmentId: task.assignment_id,
        reason: reason.trim(),
        seenPlanIds: conflicts.data.map((c) => c.plan_id),
      };
      const signature = JSON.stringify(payload);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, id: crypto.randomUUID() };
      await save({ data: { ...payload, requestId: attempt.current.id } });
      await Promise.all(
        [
          "my-work-orders",
          "work-order-plan-history",
          "work-order-assignment-history",
          "work-order-capabilities",
          "work-order-lifecycle",
          "work-order-log",
          "field-job-schedule",
          "work-order-visit-conflicts",
        ].map((key) => cache.invalidateQueries({ queryKey: [key] })),
      );
      if (mounted.current) onSaved();
    } catch (e) {
      if (mounted.current) {
        setError(e instanceof Error ? e.message : "Besøget kunne ikke gemmes.");
        void conflicts.refetch();
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-sm">
          Udfører
          <select
            className={control}
            value={person}
            onChange={(event) => setPerson(event.target.value)}
            required
          >
            <option value="">Vælg udfører</option>
            {person && !allowed && <option value={person}>Nuværende udfører</option>}
            {people.data
              ?.filter((p) => p.can_execute)
              .map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {p.display_name || p.email || "Person · " + p.user_id.slice(-8)}
                </option>
              ))}
          </select>
        </label>
        {people.isLoading && <p role="status">Henter udførere…</p>}
        {people.isError && <p role="alert">Udførerne kunne ikke hentes.</p>}
        <MoreWorkOrderPeople query={people} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            Fra dato
            <input
              type="date"
              className={control}
              required
              value={from}
              onChange={(e) => {
                if (!through || through === from) setThrough(e.target.value);
                setFrom(e.target.value);
              }}
            />
          </label>
          <label className="text-sm">
            Til dato
            <input
              type="date"
              className={control}
              required
              min={from}
              value={through}
              onChange={(e) => setThrough(e.target.value)}
            />
          </label>
          <label className="text-sm">
            Fra klokken
            <input
              type="time"
              className={control}
              value={startTime}
              required={!!endTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
          </label>
          <label className="text-sm">
            Til klokken
            <input
              type="time"
              className={control}
              value={endTime}
              required={!!startTime}
              onChange={(e) => setEndTime(e.target.value)}
            />
          </label>
        </div>
        {person && from && through && !valid && (
          <p role="status">
            Angiv begge klokkeslæt eller lad begge stå tomme. Slutningen skal ligge efter starten.
          </p>
        )}
        {valid && conflicts.isFetching && <p role="status">Kontrollerer udførerens andre besøg…</p>}
        {valid && conflicts.isError && (
          <p role="alert">
            Kalenderen kunne ikke hentes.{" "}
            <button type="button" className="underline" onClick={() => void conflicts.refetch()}>
              Prøv igen
            </button>
          </p>
        )}
        {valid && conflicts.isSuccess && conflicts.data.length > 0 && (
          <div role="status" className="rounded-xl border bg-muted p-3 text-sm">
            <p className="font-semibold">Udførerens øvrige besøg</p>
            <ul>
              {conflicts.data.map((item) => (
                <li key={item.action_id} className="mt-2">
                  {item.exact ? "Sammenfald i klokkeslæt" : "Muligt overlap på datoen"} ·{" "}
                  {item.project_name} · {item.title} ·{" "}
                  {scheduleLabel({
                    start: item.start_day,
                    end: item.end_day,
                    visitTime: item.visit_time,
                  })}
                </li>
              ))}
            </ul>
          </div>
        )}
        {valid && conflicts.isSuccess && !conflicts.data.length && (
          <p role="status">Ingen andre tildelte besøg med overlap i de sager, du kan planlægge.</p>
        )}
        <label className="block text-sm">
          Begrundelse
          <textarea
            className={control}
            required
            maxLength={2000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button
          className="min-h-11 rounded-xl bg-primary px-4 text-primary-foreground disabled:opacity-50"
          type="submit"
          disabled={
            !valid || !allowed || !reason.trim() || !conflicts.isSuccess || conflicts.isFetching
          }
        >
          {busy ? "Gemmer…" : conflicts.data?.length ? "Gem besøg trods overlap" : "Gem besøg"}
        </button>
      </fieldset>
    </form>
  );
}
