import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createActorBoundSupabaseClient } from "@/lib/supabase/client";
import {
  clearPendingUsage,
  readPendingUsage,
  storePendingUsage,
  usageAttempt,
} from "@/lib/work-order-pending-usage";
import type { ProjectScope } from "@/services/project-workspace-service";

const commandSchema = z.discriminatedUnion("operation", [
  usageAttempt.extend({ operation: z.literal("start") }),
  usageAttempt.extend({ operation: z.literal("stop"), stoppedAt: z.string().datetime() }),
]);
const visitSchema = z.object({
  id: z.string().uuid(),
  started_at: z.string().datetime({ offset: true }),
  stopped_at: z.string().datetime({ offset: true }).nullable(),
});
const table = "work_order_timer_intervals";
const fields = "id,started_at,stopped_at";
const clock = new Intl.DateTimeFormat("da-DK", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Copenhagen",
});
const button = "min-h-11 rounded-xl border px-4 py-2 font-medium disabled:opacity-50";
type Props = { scope: ProjectScope; actorId: string; actionId: string; disabled: boolean };

export function WorkOrderTimer({ scope, actorId, actionId, disabled }: Props) {
  const cache = useQueryClient();
  const key = ["work-order-timer", actorId, scope, actionId];
  const storageKey = [
    "freyra.timer.v1",
    actorId,
    scope.organizationId,
    scope.projectId,
    actionId,
  ].join(":");
  const [pending, setPending] = useState(() => readPendingUsage(storageKey, commandSchema));
  const [message, setMessage] = useState("");
  const [correctedStop, setCorrectedStop] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const db = () => createActorBoundSupabaseClient(actorId) as unknown as SupabaseClient;
  const identity = {
    action_id: actionId,
    project_id: scope.projectId,
    organization_id: scope.organizationId,
  };
  const read = () =>
    db()
      .from(table)
      .select(fields)
      .match({ ...identity, actor_id: actorId });
  const visits = useQuery({
    queryKey: key,
    retry: false,
    queryFn: async () => {
      const { data, error } = await read().order("started_at", { ascending: false }).limit(10);
      if (error) throw new Error("Besøgene kunne ikke hentes.");
      return z.array(visitSchema).parse(data);
    },
  });
  const open = visits.data?.find((visit) => visit.stopped_at === null);
  let actionLabel = open ? "Stop timer" : "Start timer";
  if (pending) actionLabel = pending.operation === "start" ? "Bekræft start" : "Bekræft stop";

  async function record() {
    if (disabled || inFlight.current || (!pending && !visits.isSuccess)) return;
    const stop = correctedStop ? new Date(correctedStop) : new Date();
    if (
      !pending &&
      open &&
      (!Number.isFinite(stop.getTime()) || stop.getTime() < Date.parse(open.started_at))
    ) {
      setMessage(
        "Sluttidspunktet ligger før start. Kontrollér telefonens ur eller angiv sluttidspunktet.",
      );
      return;
    }
    const command =
      pending ??
      (open
        ? { operation: "stop" as const, id: open.id, stoppedAt: stop.toISOString() }
        : { operation: "start" as const, id: crypto.randomUUID() });
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      storePendingUsage(storageKey, commandSchema, command);
      setPending(command);
      // Reuse the original stop even if the request has to wait for connectivity.
      const write =
        command.operation === "start"
          ? db()
              .from(table)
              .insert({ ...identity, id: command.id })
          : db()
              .from(table)
              .update({ stopped_at: command.stoppedAt })
              .match({ ...identity, actor_id: actorId, id: command.id });
      const response = await write.select(fields).maybeSingle();
      const result =
        response.error || !response.data
          ? await read().eq("id", command.id).maybeSingle()
          : response;
      const confirmed = visitSchema.safeParse(result.data);
      if (
        !confirmed.success ||
        confirmed.data.id !== command.id ||
        (command.operation === "stop" && !confirmed.data.stopped_at)
      ) {
        const code = response.error?.code;
        const stoppedWithoutAccess =
          command.operation === "stop" && !response.error && !response.data && !result.error;
        if (
          code === "42501" ||
          code === "PT409" ||
          (code === "23505" && !result.error) ||
          stoppedWithoutAccess
        ) {
          clearPendingUsage(storageKey, command.id);
          setPending(undefined);
          if (code === "23505") throw new Error("Der er allerede startet en timer på opgaven.");
          if (response.error?.details === "freyra.time_limit")
            throw new Error(
              "Dagens tid overstiger 1.440 minutter. Kontrollér den manuelt registrerede tid.",
            );
          throw new Error("Opgaven er ændret. Kontrollér tildeling og status.");
        }
        throw new Error(
          "Serveren har ikke bekræftet registreringen. Kontrollér forbindelsen og prøv igen.",
        );
      }
      clearPendingUsage(storageKey, command.id);
      setPending(undefined);
      setCorrectedStop("");
      cache.setQueryData<z.infer<typeof visitSchema>[]>(key, (old) =>
        [confirmed.data, ...(old ?? []).filter((item) => item.id !== command.id)]
          .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
          .slice(0, 10),
      );
      if (command.operation === "stop") {
        void cache.invalidateQueries({ queryKey: ["work-order-time", actorId, scope, actionId] });
        void cache.invalidateQueries({
          queryKey: ["work-order-time-summary", actorId, scope, actionId],
        });
        void cache.invalidateQueries({ queryKey: ["project-work-time", actorId, scope] });
      }
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : "Timeren kunne ikke opdateres.");
    } finally {
      void cache.invalidateQueries({ queryKey: key });
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section aria-label="Timer på opgaven" className="space-y-2 border-b pb-3">
      {open && <p role="status">Timeren kører siden {clock.format(new Date(open.started_at))}.</p>}
      {open && !pending && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2">
            Angiv sluttid ved et glemt stop
          </summary>
          <label className="block">
            Sluttidspunkt
            <input
              type="datetime-local"
              className="block min-h-11 rounded-xl border px-3 text-base"
              disabled={disabled || busy}
              value={correctedStop}
              onChange={(event) => setCorrectedStop(event.target.value)}
            />
          </label>
        </details>
      )}
      {(pending || visits.isSuccess) && (
        <button
          type="button"
          className={button + " bg-primary text-primary-foreground"}
          disabled={disabled || busy}
          onClick={() => void record()}
        >
          {busy ? "Gemmer…" : actionLabel}
        </button>
      )}
      {visits.isError && (
        <button type="button" className={button} onClick={() => void visits.refetch()}>
          Hent besøg igen
        </button>
      )}
      {message && <p role="alert">{message}</p>}
      {visits.data?.some((visit) => visit.stopped_at) && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2">Seneste registrerede besøg</summary>
          <ul>
            {visits.data
              .filter((visit) => visit.stopped_at)
              .map((visit) => (
                <li key={visit.id}>
                  {clock.format(new Date(visit.started_at))} –{" "}
                  {clock.format(new Date(visit.stopped_at!))}
                </li>
              ))}
          </ul>
        </details>
      )}
    </section>
  );
}
