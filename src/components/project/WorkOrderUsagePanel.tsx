import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createActorBoundSupabaseClient } from "@/lib/supabase/client";
import {
  equipmentStatus,
  parseWorkOrderUsage,
  usageColumns,
  usageMinutes,
  usageQuantity,
  usageRows,
} from "@/lib/work-order-usage";
import { buildCsv, downloadCsv } from "@/services/export-service";
import { logProjectExportRequest } from "@/services/audit-service";
import type { ProjectScope } from "@/services/project-workspace-service";

const button = "min-h-11 rounded-xl border px-3 text-sm disabled:opacity-50";
const number = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 2 });
const stamp = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Copenhagen",
});
type Props = { scope: ProjectScope; actorId: string; actionId: string };

export function WorkOrderUsagePanel(props: Props) {
  return (
    <Usage
      key={[props.actorId, props.scope.organizationId, props.scope.projectId, props.actionId].join(
        ":",
      )}
      {...props}
    />
  );
}
function Usage({ scope, actorId, actionId }: Props) {
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const downloading = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      downloading.current?.abort();
    },
    [],
  );
  const query = useQuery({
    queryKey: ["work-order-usage", actorId, scope, actionId],
    retry: false,
    enabled: active,
    queryFn: async ({ signal }) => {
      const db = createActorBoundSupabaseClient(actorId) as unknown as SupabaseClient;
      const { data, error } = await db
        .rpc("get_work_order_usage", {
          p_organization_id: scope.organizationId,
          p_project_id: scope.projectId,
          p_action_id: actionId,
        })
        .abortSignal(signal);
      if (error) throw new Error("Forbruget kunne ikke hentes.");
      return parseWorkOrderUsage(data, { ...scope, actionId });
    },
  });
  const value = query.isSuccess ? query.data : undefined;
  const time = value && usageMinutes(value);
  async function download() {
    if (!value || query.isFetching || downloading.current) return;
    const controller = new AbortController();
    downloading.current = controller;
    setMessage("");
    setBusy(true);
    try {
      const fresh = await query.refetch({ throwOnError: true });
      controller.signal.throwIfAborted();
      if (!fresh.data || JSON.stringify(fresh.data) !== JSON.stringify(value)) {
        setMessage("Forbruget er ændret. Gennemgå de nye tal, og hent igen.");
        return;
      }
      const filename = "gofreyra-jobforbrug-" + actionId + ".csv";
      const csv = buildCsv(usageRows(value), usageColumns);
      await logProjectExportRequest({
        projectId: scope.projectId,
        actorId,
        format: "csv",
        entityType: "work_orders",
        filename,
      });
      controller.signal.throwIfAborted();
      downloadCsv(csv, filename);
      setMessage("CSV-udtrækket er klar.");
    } catch {
      if (!controller.signal.aborted)
        setMessage("Udtrækket kunne ikke bekræftes. Kontrollér din adgang og prøv igen.");
    } finally {
      downloading.current = null;
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Plan og forbrug"
      className="space-y-3 rounded-xl border p-3 text-sm [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">Plan og forbrug</h4>
        <button
          type="button"
          className={button}
          disabled={busy || query.isFetching}
          onClick={() => {
            setMessage("");
            if (active) void query.refetch();
            else setActive(true);
          }}
        >
          {!active
            ? "Vis forbrug"
            : query.isFetching
              ? "Henter…"
              : query.isError
                ? "Prøv igen"
                : "Opdater"}
        </button>
      </div>
      {query.isError && <p role="alert">Forbruget kunne ikke kontrolleres.</p>}
      {active && value && time && (
        <>
          <p className="font-medium">{value.title}</p>
          <dl className="grid gap-2 rounded-lg bg-muted/50 p-3 sm:grid-cols-3">
            <div>
              <dt>Planlagt</dt>
              <dd>
                {time.planned === null ? "Intet estimat" : number.format(time.planned) + " min."}
              </dd>
            </div>
            <div>
              <dt>Efter pause</dt>
              <dd className="font-semibold">{time.actual} min.</dd>
            </div>
            <div>
              <dt>Afvigelse</dt>
              <dd>
                {time.difference === null
                  ? "Ukendt"
                  : time.difference === 0
                    ? "Som planlagt"
                    : number.format(Math.abs(time.difference)) +
                      " min. " +
                      (time.difference > 0 ? "over" : "under")}
              </dd>
            </div>
          </dl>
          <p>
            {value.time.approved} min. godkendt · {value.time.pending} min. afventer. Pauser på{" "}
            {value.time.breaks} min. er trukket fra.
          </p>
          {value.time.rejected > 0 && <p>{value.time.rejected} min. afvist og udeladt.</p>}
          <h5 className="font-medium">Materialer</h5>
          {value.materials.length ? (
            <ul>
              {value.materials.map((row) => (
                <li key={JSON.stringify([row.material, row.unit])}>
                  {row.material} · {usageQuantity(row)}
                </li>
              ))}
            </ul>
          ) : (
            <p>Ingen registrerede materialer.</p>
          )}
          <h5 className="font-medium">Udstyr</h5>
          {value.equipment.length ? (
            <ul className="space-y-2">
              {value.equipment.map((row) => (
                <li key={row.id}>
                  <p>
                    {row.name} · {equipmentStatus(row)}
                  </p>
                  <p>
                    Reservation {row.start}
                    {row.end !== row.start ? " – " + row.end : ""}
                  </p>
                  {row.out && <p>Udleveret {stamp.format(new Date(row.out))}</p>}
                  {row.returned && <p>Afleveret {stamp.format(new Date(row.returned))}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p>Ingen reservationer.</p>
          )}
          <p className="text-muted-foreground">
            Udtrækket viser alle dage på jobbet. Der dannes ingen faktura.
          </p>
          <button
            type="button"
            className={button + " bg-primary text-primary-foreground"}
            disabled={busy || query.isFetching}
            onClick={() => void download()}
          >
            {busy ? "Kontrollerer…" : "Hent jobforbrug som CSV"}
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
