import { useState, useMemo, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { getSurveyRoundAccess } from "@/lib/survey-round.functions";
import { getOpenActionsByProject } from "@/services/actions-service";
import { getWatercourseVersions } from "@/services/watercourse-service";
import { listWatercoursePhotos, type WatercoursePhoto } from "@/services/project-media-service";
import {
  listWatercourseObservations,
  OBSERVATION_KIND_LABELS,
} from "@/services/watercourse-observations";
import {
  validateCenterline,
  validateSegments,
  segmentGeometry,
  centerlineLength,
} from "@/services/watercourse-geometry";
import { WatercourseObservationPanel } from "./WatercourseObservationPanel";

export type ReachOverlay = {
  lines: { id: string; points: number[][] }[];
  selected: string;
  select: (id: string) => void;
  point?: { lat: number; lng: number };
};
type Props = {
  projectId: string;
  organizationId: string | null;
  slug: string;
  children: (overlay: ReachOverlay | undefined, accessVerified: boolean) => ReactNode;
};
type Choice = { version: string; segment: string; month: string; photo: string; job: string };
const empty: Choice = { version: "", segment: "", month: "", photo: "", job: "" };
// One transient return point. Never store originals, form drafts or authorisation.
let back: { scope: string; choice: Choice } | undefined;
const field = "block min-h-11 w-full min-w-0 rounded border p-2 bg-background";
const link = "inline-flex min-h-11 items-center underline mr-4";
function denied(error: unknown) {
  const e = error as { code?: string; status?: number; statusCode?: number } | null;
  const status = e?.status ?? e?.statusCode;
  return e?.code === "42501" || e?.code === "access" || status === 401 || status === 403;
}
function monthOf(photo: WatercoursePhoto) {
  return (photo.localCaptureDate || photo.capturedAt || "").slice(0, 7);
}
function position(photo?: WatercoursePhoto) {
  const p = photo?.coordinates;
  return p &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
    ? p
    : undefined;
}

export function ReachMap(props: Props) {
  const { user, orgId, loading, refreshing, authError } = useAuth();
  const { projectId, organizationId } = props;
  const actorId = user?.id;
  const scope = JSON.stringify([actorId, organizationId, projectId]);
  const load = useServerFn(getSurveyRoundAccess);
  const allowed = !!actorId && !!organizationId && orgId === organizationId && !authError;
  const access = useQuery({
    queryKey: ["reach-map-access", actorId, organizationId, projectId],
    queryFn: () => load({ data: { projectId } }),
    enabled: allowed && !loading,
    staleTime: 0,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const verified =
    allowed &&
    !access.isError &&
    !access.isPlaceholderData &&
    access.data?.projectId === projectId &&
    access.data.userId === actorId;
  useEffect(() => {
    if (
      (!loading && (back?.scope !== scope || !allowed)) ||
      (!loading && !access.isPending && !verified) ||
      authError
    )
      back = undefined;
  }, [scope, verified, loading, access.isPending, authError, allowed]);
  if (!loading && verified && access.isFetchedAfterMount && actorId && organizationId)
    return (
      <ReachSelection
        key={scope}
        {...props}
        organizationId={organizationId}
        actorId={actorId}
        scope={scope}
        checking={!!refreshing || access.fetchStatus !== "idle"}
        canEdit={!!access.data?.canPersist && !refreshing && access.fetchStatus === "idle"}
      />
    );
  return (
    <>
      {props.children(undefined, false)}
      <p role="status">
        Projektets vandløb ·{" "}
        {loading || (allowed && access.isFetching)
          ? "Kontrollerer adgang…"
          : !allowed || denied(access.error)
            ? "Ingen adgang"
            : "Adgang kunne ikke bekræftes"}
      </p>
    </>
  );
}

function ReachSelection({
  projectId,
  organizationId,
  actorId,
  scope,
  slug,
  canEdit,
  checking,
  children,
}: Props & {
  organizationId: string;
  actorId: string;
  scope: string;
  canEdit: boolean;
  checking: boolean;
}) {
  const [choice, set] = useState(() => (back?.scope === scope ? back.choice : empty));
  useEffect(() => {
    back = undefined;
  }, []);
  const versions = useQuery({
    queryKey: ["watercourse-versions", organizationId, projectId, actorId],
    queryFn: () => getWatercourseVersions(projectId, organizationId),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const photos = useQuery({
    queryKey: ["observation-photos", actorId, projectId],
    queryFn: () => listWatercoursePhotos(projectId),
    retry: false,
  });
  const observations = useQuery({
    queryKey: ["watercourse-observations", organizationId, projectId, actorId],
    queryFn: () => listWatercourseObservations(projectId, organizationId),
    retry: false,
  });
  const jobs = useQuery({
    queryKey: ["reach-open-actions", organizationId, projectId, actorId],
    queryFn: () => getOpenActionsByProject(projectId),
    retry: false,
  });
  const line = versions.data?.[0];
  const lines = useMemo(() => {
    if (!line || line.project_id !== projectId || line.organization_id !== organizationId) return;
    try {
      const geometry = validateCenterline(line.geometry);
      validateSegments(line.segments, centerlineLength(geometry));
      return line.segments.map((s) => ({
        id: s.id,
        points: segmentGeometry(geometry, s).coordinates,
      }));
    } catch {
      return;
    }
  }, [line, projectId, organizationId]);
  const queries = [versions, photos, observations];
  // A missing centreline is valid. A failed or pending version read is not proof of access.
  const accessVerified =
    !checking &&
    versions.isSuccess &&
    versions.fetchStatus === "idle" &&
    !versions.isPlaceholderData &&
    ![photos, observations, jobs].some((q) => denied(q.error));
  const message = checking
    ? "Kontrollerer adgang…"
    : queries.some((q) => denied(q.error))
      ? "Ingen adgang"
      : queries.some((q) => q.isError)
        ? "Data mangler · antal ukendt"
        : queries.some((q) => q.isFetching || q.isPending)
          ? "Henter vandløbsdata…"
          : !line
            ? "Centerlinje mangler"
            : !lines
              ? "Geometri utilgængelig"
              : !lines.length
                ? "Ingen delstrækninger"
                : "";
  if (message || !lines || !line || !photos.data || !observations.data)
    return (
      <>
        {children(undefined, accessVerified)}
        <p role="status">Projektets vandløb · {message || "Data mangler"}</p>
      </>
    );
  const c = choice.version === line.id ? choice : { ...empty, version: line.id };
  const segment = line.segments.find((s) => s.id === c.segment);
  const select = (segment: string) =>
    segment !== c.segment && set({ ...empty, version: line.id, month: c.month, segment });
  const candidates = photos.data.filter((p) => !c.month || monthOf(p) === c.month);
  const photo = segment && candidates.find((p) => p.id === c.photo);
  const point = position(photo);
  const rows = observations.data.filter(
    (o) =>
      o.project_id === projectId &&
      o.organization_id === organizationId &&
      o.centerline_version_id === line.id &&
      o.segment_id === segment?.id &&
      (photo
        ? o.source_ids.includes(photo.id)
        : !c.month || candidates.some((p) => o.source_ids.includes(p.id))),
  );
  const actions =
    jobs.isError || jobs.isFetching
      ? []
      : (jobs.data?.filter((a) => a.project_id === projectId) ?? []);
  const job = segment && actions.find((a) => a.id === c.job);
  const remember = () => {
    back = { scope, choice: { ...c, photo: photo?.id ?? "", job: job?.id ?? "" } };
  };
  return (
    <>
      {children({ lines, selected: segment?.id ?? "", select, point }, accessVerified)}
      <section
        className="space-y-3 rounded-xl border p-4 text-sm break-words"
        aria-label="Projektets vandløb"
      >
        <h2 className="font-semibold">Projektets vandløb · version {line.version}</h2>
        <p>
          {line.source || "Kilde ukendt"} · oprettet {line.created_at.slice(0, 10)} · {line.method}.
          Stationering i meter fra linjens start er beregnet. Nøjagtighed ukendt.
        </p>
        {choice.version && choice.version !== line.id && (
          <p role="status">Ny linjeversion. Vælg sted igen.</p>
        )}
        <label className="block">
          Delstrækning på kortet
          <select
            className={field}
            value={segment?.id ?? ""}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Vælg på kortet eller her</option>
            {line.segments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.fromM} - {s.toM} m
              </option>
            ))}
          </select>
        </label>
        {segment && (
          <>
            <label className="block">
              Optagemåned efter kildedato (tom viser alle)
              <input
                className={field}
                type="month"
                value={c.month}
                onChange={(e) => set({ ...c, month: e.target.value, photo: "", job: "" })}
              />
            </label>
            <label className="block">
              Projektfoto · placering på strækningen vælges manuelt
              <select
                className={field}
                value={photo?.id ?? ""}
                onChange={(e) => set({ ...c, photo: e.target.value, job: "" })}
              >
                <option value="">Vælg kildefoto</option>
                {candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} · {p.localCaptureDate || p.capturedAt || "Dato ukendt"}
                    {!position(p) && " · GPS mangler"}
                  </option>
                ))}
              </select>
            </label>
            {photo && (
              <p>
                {point
                  ? "Fotopunkt (bredde, længde) " + point.lat + ", " + point.lng
                  : "GPS mangler · ingen markør"}
              </p>
            )}
            <p role="status">
              {!candidates.length
                ? "Fotodata mangler i perioden"
                : "Synlige observationer i udvalget · " + rows.length}
            </p>
            {rows.map((o) => (
              <p key={o.id}>
                {OBSERVATION_KIND_LABELS[o.kind]} · {o.feature_key} · {o.created_at.slice(0, 10)} ·
                {o.watercourse_observation_reviews
                  ? " Fagligt godkendt"
                  : " Afventer faglig vurdering"}
              </p>
            ))}
            {photo && (
              <WatercourseObservationPanel
                key={JSON.stringify([line.id, segment.id, photo.id, c.month])}
                projectId={projectId}
                organizationId={organizationId}
                actorId={actorId}
                canEdit={canEdit}
                place={{ version: line.id, segment: segment.id, photo: photo.id }}
              />
            )}
            <label className="block">
              Åbne job på sagen · manuelt valg uden gemt stedkobling
              <select
                className={field}
                value={job?.id ?? ""}
                onChange={(e) => set({ ...c, job: e.target.value })}
              >
                <option value="">
                  {jobs.isError
                    ? denied(jobs.error)
                      ? "Ingen adgang til job"
                      : "Job utilgængelige"
                    : jobs.isFetching
                      ? "Henter job…"
                      : actions.length
                        ? "Vælg job"
                        : "Ingen synlige åbne job"}
                </option>
                {actions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>
            <Link
              className={link}
              to="/app/projects/$slug"
              params={{ slug }}
              onClick={remember}
              search={{ tab: "handlinger", task: job?.id, work: "plan" }}
            >
              {job ? "Åbn job" : "Planlægning"}
            </Link>
            <Link
              className={link}
              to="/app/projects/$slug"
              params={{ slug }}
              onClick={remember}
              search={{ tab: "rapporter", task: job?.id }}
            >
              Rapportgrundlag
            </Link>
            <p>Brug Tilbage i samme fane. Gem observationen først. Ugemt tekst følger ikke med.</p>
          </>
        )}
      </section>
    </>
  );
}
