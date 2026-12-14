import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { format } from "date-fns";
import { z } from "zod";
import { CalendarDate } from "@/lib/action-execution";
import { createActorBoundSupabaseClient } from "@/lib/supabase/client";
import type { ProjectScope } from "@/services/project-workspace-service";
import { useWorkOrderPeople } from "./useWorkOrderPeople";

const rowSchema = z.object({
  time_id: z.string().uuid(),
  actor_id: z.string().uuid(),
  version: z.number().int().positive(),
  minutes: z.number().int().min(0).max(1440),
  approved: z.boolean(),
  break_minutes: z.number().int().min(0).max(1440),
  rejection: z.string().nullable(),
  correction: z.string(),
});
const button = "min-h-11 rounded-xl border px-3 text-sm disabled:opacity-50";

export function WorkOrderTimeReview({
  scope,
  actorId,
  actionId,
  initialDate,
}: {
  scope: ProjectScope;
  actorId: string;
  actionId: string;
  initialDate?: string;
}) {
  const cache = useQueryClient();
  const people = useWorkOrderPeople(scope, actorId);
  const [date, setDate] = useState(() => initialDate ?? format(new Date(), "yyyy-MM-dd"));
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [rejection, setRejection] = useState<{ id: string; reason: string }>();
  const writing = useRef(false);
  const key = ["work-order-time-review", actorId, scope, actionId, date];
  const db = () => createActorBoundSupabaseClient(actorId) as unknown as SupabaseClient;
  const review = useQuery({
    queryKey: key,
    retry: false,
    enabled: CalendarDate.safeParse(date).success,
    queryFn: async ({ signal }) => {
      const rows: z.infer<typeof rowSchema>[] = [];
      let after: string | null = null;
      for (;;) {
        const { data, error } = await db()
          .rpc("list_work_order_time_decisions", {
            p_organization_id: scope.organizationId,
            p_project_id: scope.projectId,
            p_action_id: actionId,
            p_work_date: date,
            p_after_actor_id: after,
          })
          .abortSignal(signal);
        if (error) throw new Error("Registreringerne kunne ikke hentes.");
        const page = z.array(rowSchema).max(100).parse(data);
        rows.push(...page);
        if (page.length < 100) return rows;
        after = page[page.length - 1].actor_id;
      }
    },
  });
  async function decide(row: z.infer<typeof rowSchema>, reason?: string) {
    if (writing.current || row.approved || row.rejection || row.actor_id === actorId) return;
    if (reason !== undefined && (!reason.trim() || rejection?.id !== row.time_id)) return;
    const table = reason ? "work_order_time_rejections" : "work_order_time_approvals";
    const fields = reason ? "time_id,reason" : "time_id";
    writing.current = true;
    setBusy(row.time_id);
    setError("");
    try {
      const result = await db()
        .from(table)
        .insert({ time_id: row.time_id, ...(reason ? { reason: reason.trim() } : {}) })
        .select(fields)
        .single();
      const receipt = result.error
        ? await db().from(table).select(fields).eq("time_id", row.time_id).maybeSingle()
        : result;
      const saved = receipt.data as { time_id?: string; reason?: string } | null;
      if (saved?.time_id !== row.time_id || (reason && saved.reason !== reason.trim()))
        setError(
          result.error?.code === "PT409" || result.error?.code === "40001"
            ? "Tidsregistreringen er ændret. Gennemgå den aktuelle version."
            : "Beslutningen kunne ikke bekræftes. Prøv igen.",
        );
      else setRejection(undefined);
      await review.refetch();
      await cache.invalidateQueries({ queryKey: ["work-order-time", actorId, scope, actionId] });
      void cache.invalidateQueries({ queryKey: ["project-work-time", actorId, scope] });
      void cache.invalidateQueries({ queryKey: ["work-order-usage", actorId, scope, actionId] });
      void cache.invalidateQueries({
        queryKey: ["work-order-time-summary", actorId, scope, actionId],
      });
    } catch {
      setError("Beslutningen kunne ikke bekræftes. Prøv igen.");
    } finally {
      writing.current = false;
      setBusy(undefined);
    }
  }
  return (
    <div className="space-y-3 pt-2 text-sm">
      <p>
        Godkend den viste tid efter pause, eller afvis med en begrundelse. En rettelse kræver ny
        gennemgang.
      </p>
      <label className="block">
        Dato for timegodkendelse
        <input
          type="date"
          value={date}
          disabled={!!busy || !!rejection}
          className="mt-1 block min-h-11 rounded-xl border bg-background px-3 text-base"
          onChange={(event) => {
            setDate(event.target.value);
            setError("");
          }}
        />
      </label>
      {review.isPending && date && <p role="status">Henter tidsregistreringer…</p>}
      {review.isError && (
        <button type="button" className={button} onClick={() => void review.refetch()}>
          Hent tidsregistreringer igen
        </button>
      )}
      {review.isSuccess && !review.data.length && <p>Ingen tidsregistreringer på datoen.</p>}
      {error && <p role="alert">{error}</p>}
      {rejection &&
        review.isSuccess &&
        !review.data.some(
          (row) => row.time_id === rejection.id && !row.approved && !row.rejection,
        ) && (
          <div role="alert" className="space-y-2 [overflow-wrap:anywhere]">
            <p>Registreringen er ændret. Din begrundelse blev ikke sendt til en ny version.</p>
            <p>{rejection.reason}</p>
            <button type="button" className={button} onClick={() => setRejection(undefined)}>
              Luk udkast
            </button>
          </div>
        )}
      {review.isSuccess && review.data.length > 0 && (
        <ul className="space-y-2">
          {review.data.map((row) => {
            const person = people.data?.find((member) => member.user_id === row.actor_id);
            return (
              <li key={row.time_id} className="space-y-1 rounded-lg border p-3">
                <p className="font-medium">
                  {person?.display_name || person?.email || "Udfører " + row.actor_id.slice(-8)}
                </p>
                <p>
                  {row.minutes} min. · Pause {row.break_minutes} min. · Version {row.version}
                </p>
                {row.correction && (
                  <p className="[overflow-wrap:anywhere]">Rettelse · {row.correction}</p>
                )}
                {row.approved ? (
                  <p>Godkendt</p>
                ) : row.rejection ? (
                  <p className="[overflow-wrap:anywhere]">Afvist · {row.rejection}</p>
                ) : row.actor_id === actorId ? (
                  <p>Afventer godkendelse fra en anden projektleder.</p>
                ) : rejection?.id === row.time_id ? (
                  <div className="space-y-2">
                    <label className="block">
                      Begrund afvisning af version {row.version}
                      <textarea
                        className="mt-1 block w-full rounded-lg border bg-background p-2 text-base"
                        disabled={!!busy}
                        value={rejection.reason}
                        maxLength={1000}
                        onChange={(event) =>
                          setRejection({ ...rejection, reason: event.target.value })
                        }
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={button}
                        disabled={!!busy || review.isFetching || !rejection.reason.trim()}
                        onClick={() => void decide(row, rejection.reason)}
                      >
                        Send afvisning
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={!!busy}
                        onClick={() => setRejection(undefined)}
                      >
                        Fortryd
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={!!busy || review.isFetching || !!rejection}
                      onClick={() => void decide(row)}
                    >
                      {busy === row.time_id ? "Godkender…" : "Godkend version " + row.version}
                    </button>
                    <button
                      type="button"
                      className={button}
                      disabled={!!busy || review.isFetching || !!rejection}
                      onClick={() => {
                        setError("");
                        setRejection({ id: row.time_id, reason: "" });
                      }}
                    >
                      Afvis tid
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
