import { useId, useLayoutEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { atlasPhotoBasis } from "@/lib/atlas-navigation";
import { photoDateLabel, type AtlasPhoto } from "@/lib/photo-atlas";
import type { ProjectMediaItem } from "@/lib/platform/media-types";
import type { WorkOrderScope } from "@/lib/work-order-access";
import { SubmissionPageSchema, SubmissionVersionSchema } from "@/lib/work-order-submission";
import { listProjectWorkOrderSubmissions } from "@/lib/work-order-submission.functions";
import type { ProjectScope } from "@/services/project-workspace-service";

type Props = {
  actorId?: string;
  scope: ProjectScope;
  projectName: string;
  photo: AtlasPhoto;
  media: ProjectMediaItem[];
  onChanged: () => void;
};

function pinnedSource(raw: unknown, scope: WorkOrderScope, uploadId: string, sha: string) {
  // The submission schema checks the nested action, attached state and observation pin.
  const parsed = SubmissionVersionSchema.safeParse(raw);
  if (!parsed.success) return null;
  const packet = parsed.data;
  if (
    packet.organization_id !== scope.organizationId ||
    packet.project_id !== scope.projectId ||
    packet.action_id !== scope.actionId
  )
    return null;
  const matches = packet.snapshot.evidence.filter(
    (row) => row.upload_id === uploadId || row.original_snapshot.sha256 === sha,
  );
  const [row] = matches;
  if (matches.length !== 1 || row.upload_id !== uploadId || row.original_snapshot.sha256 !== sha)
    return null;
  const observation = row.observation_snapshot;
  const plan = packet.snapshot.plan.plan;
  const versions = [
    { label: "Bilagsversion", version: row.version, id: row.id },
    { label: "Registreringsversion", version: observation.version, id: observation.id },
    { label: "Afleveringsversion", version: packet.version, id: packet.id },
  ];
  return {
    versions,
    time: row.original_snapshot.capturedAt,
    stamp: JSON.stringify([
      versions,
      packet.basis_hash,
      row.evidence_id,
      row.original_snapshot.objectId,
      row.original_snapshot.objectVersion,
      row.original_snapshot.capturedAt,
      row.original_snapshot.capture,
      observation.values,
      plan.siteId,
      plan.visitStops,
      plan.locationNote,
      plan.watercourseVersionId,
      plan.watercourse,
      packet.snapshot.execution.values.reach,
    ]),
  };
}

const uuid = z.string().uuid();
const captureTime = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Copenhagen",
});
type Source = ReturnType<typeof pinnedSource>;

export function AtlasPhotoSource({ actorId, scope, projectName, photo, media, onChanged }: Props) {
  const id = useId();
  const list = useServerFn(listProjectWorkOrderSubmissions);
  const items = media.filter((item) => item.id === photo.id);
  const item = items.length === 1 ? items[0] : undefined;
  const sha = photo.sha256?.toLowerCase();
  const canCheck =
    uuid.safeParse(actorId).success &&
    uuid.safeParse(photo.id).success &&
    item?.projectId === scope.projectId &&
    item.status !== "archived" &&
    !!sha &&
    /^[a-f0-9]{64}$/.test(sha) &&
    item.sha256?.toLowerCase() === sha;
  const basis = JSON.stringify([
    actorId,
    scope.organizationId,
    scope.projectId,
    canCheck,
    atlasPhotoBasis(photo, "", items, scope.projectId),
  ]);
  const previous = useRef<{ basis: string; stamp: string } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [panel, setPanel] = useState<{ basis: string; source: Source | "loading" } | null>(null);
  const open = panel?.basis === basis;
  // Discard the old panel even if the same photo is selected again before a reply arrives.
  if (panel && panel.basis !== basis) setPanel(null);

  useLayoutEffect(() => () => pending.current?.abort(), [basis]);
  useLayoutEffect(() => {
    if (previous.current && previous.current.basis !== basis) {
      previous.current = null;
      onChanged();
    }
  }, [basis, onChanged]);

  async function toggle() {
    pending.current?.abort();
    if (open) return setPanel(null);
    const input = SubmissionPageSchema.safeParse({
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      actionId: item?.actionId,
      beforeVersion: null,
      pageSize: 1,
    });
    let source: Source = null;
    if (canCheck && sha && input.success) {
      const request = new AbortController();
      pending.current = request;
      setPanel({ basis, source: "loading" });
      try {
        const page = await list({ data: input.data, signal: request.signal });
        if (page.items.length === 1)
          source = pinnedSource(page.items[0], input.data, photo.id, sha);
      } catch {
        // Access errors and missing links must not expose a previously opened packet.
      }
      if (request.signal.aborted) return;
    }
    if (previous.current && previous.current.stamp !== source?.stamp) {
      previous.current = null;
      setPanel(null);
      onChanged();
      return;
    }
    if (source) previous.current = { basis, stamp: source.stamp };
    setPanel({ basis, source });
  }

  const source = open && panel.source !== "loading" ? panel.source : null;
  const time = source ? source.time : photo.time;
  const zoned = time && /(?:Z|[+-]\d{2}:\d{2})$/.test(time) && Number.isFinite(Date.parse(time));
  return (
    <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
      <button
        type="button"
        className="min-h-11 rounded-lg border px-3 py-2 font-medium text-primary focus-visible:outline-2 focus-visible:outline-offset-2"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => void toggle()}
      >
        {open ? "Skjul kilde" : "Vis kilde"}
      </button>
      <div id={id} hidden={!open} className="mt-2 space-y-3 rounded-lg border p-3">
        {open && (
          <>
            <dl className="space-y-2">
              <div>
                <dt className="font-medium">Sag</dt>
                <dd>
                  {projectName} · {scope.projectId}
                </dd>
              </div>
              <div>
                <dt className="font-medium">Foto</dt>
                <dd>
                  {photo.filename} · {photo.id}
                </dd>
              </div>
              <div>
                <dt className="font-medium">
                  {source ? "Optagetid fra bilaget" : "Optagetid i fotoatlas"}
                </dt>
                <dd>
                  {time && zoned ? (
                    <time dateTime={time}>
                      Optaget {captureTime.format(new Date(time))} dansk tid
                    </time>
                  ) : !source && photo.time ? (
                    photoDateLabel({ ...photo, date: photo.time.slice(0, 10) })
                  ) : (
                    "Ukendt optagetid"
                  )}
                </dd>
              </div>
            </dl>
            <div className="space-y-2 border-t pt-2" aria-live="polite">
              <h3 className="font-semibold">Seneste aflevering</h3>
              {panel.source === "loading" ? (
                <p>Kontrollerer bilag…</p>
              ) : source ? (
                <dl className="space-y-2">
                  {source.versions.map((row) => (
                    <div key={row.label}>
                      <dt className="font-medium">
                        {row.label} v{row.version}
                      </dt>
                      <dd className="text-xs text-muted-foreground">{row.id}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>
                  Ukendt bilagsversion. Fotoet kunne ikke knyttes entydigt til den seneste
                  aflevering.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
