import { useEffect, useId, useMemo, useRef, useState } from "react";
import { deniedLayer, readReachLayer } from "./reach-layer";
import { useQuery } from "@tanstack/react-query";
import { ProjectGeometryMap } from "@/components/data-foundation/ProjectGeometryMap";
import type { ProjectGeometry } from "@/lib/supabase/types";
import { getWatercourseVersions } from "@/services/watercourse-service";
import { listWatercourseObservations } from "@/services/watercourse-observations";
import { listWatercoursePhotos } from "@/services/project-media-service";
import { listFieldJobActionsForActor } from "@/services/field-job-cards-service";
import { WatercourseObservationPanel } from "./WatercourseObservationPanel";
import {
  resolveSavedObservation,
  type SavedObservation,
  type ReturnAction,
} from "./saved-observation";
import { ReachEvidence } from "./ReachEvidence";
import { selectAt } from "./reach-selection";
import {
  activeObservations,
  belongsToScope,
  initialSelection,
  overlayFor,
  pickLine,
  pickPeriod,
  pickSegment,
  reachDestination,
  validReach,
  type Scope,
} from "./reach-selection";

interface Props extends Scope {
  actorId: string;
  projectName: string;
  geometry: ProjectGeometry;
  access: "loading" | "checking" | "denied" | "read" | "edit";
  tab: string;
  task?: string;
  onNavigate: (search: ReturnType<typeof reachDestination>) => void;
}

const input = "mt-1 min-h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base";
const button = "min-h-11 rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50";
export function ReachJourney(props: Props) {
  const { tab, actorId, organizationId, projectId, access } = props;
  const [visited, setVisited] = useState(tab === "livekort");
  useEffect(() => {
    if (tab === "livekort") setVisited(true);
  }, [tab]);
  if (!visited && tab !== "livekort") return null;
  if (!actorId || !organizationId || !projectId || access === "denied")
    return tab === "livekort" ? (
      <p role="alert">Ingen adgang til strækninger i denne sag.</p>
    ) : null;
  if (access === "loading")
    return tab === "livekort" ? <p role="status">Kontrollerer adgang til kortet…</p> : null;
  return (
    <div hidden={access === "checking"}>
      <ReachContent key={[actorId, organizationId, projectId].join(":")} {...props} />
    </div>
  );
}

function ReachContent(props: Props) {
  const { actorId, projectId, organizationId, tab, geometry, projectName, task, onNavigate } =
    props;
  const scope = { projectId, organizationId };
  const [s, set] = useState(initialSelection);
  const [started, setStarted] = useState(false);
  const [linked, setLinked] = useState(false);
  const [form, setForm] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasAway = useRef(false);
  const map = tab === "livekort";
  useEffect(() => {
    if (map && wasAway.current) {
      heading.current?.focus();
      heading.current?.scrollIntoView({ block: "start" });
    }
    wasAway.current = !map;
  }, [map]);
  // Keep the existing prefixes for invalidation, but never join a request
  // from a previous visit or from an independently mounted editor.
  const visit = useId();
  const opts = {
    enabled: started && props.access !== "checking",
    retry: false as const,
    gcTime: 0,
  };
  const versions = useQuery({
    ...opts,
    queryKey: ["watercourse-versions", organizationId, projectId, actorId, visit],
    queryFn: ({ signal }) =>
      readReachLayer(signal, () => getWatercourseVersions(projectId, organizationId)),
  });
  const observations = useQuery({
    ...opts,
    queryKey: ["watercourse-observations", organizationId, projectId, actorId, visit],
    queryFn: ({ signal }) =>
      readReachLayer(signal, () => listWatercourseObservations(projectId, organizationId)),
  });
  const photos = useQuery({
    ...opts,
    queryKey: ["observation-photos", actorId, projectId, organizationId, visit],
    queryFn: ({ signal }) => readReachLayer(signal, () => listWatercoursePhotos(projectId)),
  });
  const jobs = useQuery({
    ...opts,
    queryKey: ["reach-jobs", actorId, organizationId, projectId, visit],
    queryFn: ({ signal }) =>
      readReachLayer(signal, () => listFieldJobActionsForActor(scope, actorId, signal)),
  });
  const lines = useMemo(
    () =>
      versions.data?.filter(
        (v) => belongsToScope(v, { projectId, organizationId }) && validReach(v),
      ) ?? [],
    [versions.data, projectId, organizationId],
  );
  const line = lines.find((v) => v.id === s.lineId);
  const seg = line?.segments.find((v) => v.id === s.segmentId);
  const options = activeObservations(observations.data ?? [], scope, s);
  const obs = seg && options.find((o) => o.id === s.observationId);
  const sources =
    photos.data?.filter(
      (p) => (!p.projectId || p.projectId === projectId) && obs?.source_ids.includes(p.id),
    ) ?? [];
  const photo = sources.find((p) => p.id === s.source);
  const eligibleJobs = jobs.data?.filter((j) => !photo?.actionId || j.id === photo.actionId) ?? [];
  const job = eligibleJobs.find((j) => j.id === s.job);
  const overlay = useMemo(
    () =>
      line
        ? {
            ...overlayFor(line, s, photo),
            pick: (lng: number, lat: number) => {
              if (form) return;
              set(selectAt(line, s, lng, lat));
              setLinked(false);
            },
          }
        : undefined,
    [line, s, photo, form],
  );
  const queries = [versions, observations, photos];
  const denied = queries.find((q) => q.isError && deniedLayer(q.error));
  const error = denied ?? queries.find((q) => q.isError);
  const pending = queries.some((q) => q.isPending);
  const checking =
    queries.some((q) => q.isFetching) || jobs.isFetching || props.access === "checking";
  const ready = !!(
    obs &&
    photo &&
    job &&
    overlay?.station &&
    !error &&
    !pending &&
    !checking &&
    !jobs.error
  );
  const change = (next: typeof s) => {
    set(next);
    setLinked(false);
    setForm(false);
  };
  const mapReturn = (saved: SavedObservation): ReturnAction => {
    if (checking || pending) return { message: "Kontrollerer den gemte observation…" };
    const target =
      !error &&
      photo &&
      seg &&
      resolveSavedObservation(saved, observations.data ?? [], { ...s, ...scope, actorId });
    if (!target)
      return {
        message: "Registreringen kan ikke bekræftes på kortet. Dit tidligere valg er bevaret.",
      };
    if (target.outside)
      return {
        message:
          "Gemt i " + target.outside + ", uden for den valgte måned. Dit kortvalg er uændret.",
      };
    const id = target.id;
    if (!id || !options.some((o) => o.id === id))
      return { message: "Registreringen kan ikke bekræftes på kortet." };
    return {
      message: "Observationen er gemt til faglig gennemgang.",
      show: () => {
        change({ ...s, observationId: id });
        heading.current?.focus();
        heading.current?.scrollIntoView({ block: "start" });
      },
    };
  };
  const go = (dest: "handlinger" | "rapporter") => {
    if (ready) {
      setLinked(true);
      onNavigate(reachDestination(dest, s.job));
    }
  };
  if (!geometry.hasValidGeometry || !geometry.polygon)
    return map ? (
      <p role="status">
        Projektgrænsen er ukendt. Tilføj en gyldig polygon for at vælge en strækning.
      </p>
    ) : null;
  if (!started)
    return map ? (
      <button type="button" className={button} onClick={() => setStarted(true)}>
        Vælg delstrækning og observation
      </button>
    ) : null;
  if (error)
    return map || linked ? (
      <p role="alert">
        {denied
          ? "Ingen adgang til kortets kilder i denne sag."
          : "Kortets kilder er ukendte. Data kunne ikke hentes."}{" "}
        <button className={button} onClick={() => void error.refetch()}>
          Hent igen
        </button>
      </p>
    ) : null;
  if (pending) return map ? <p role="status">Henter strækninger og observationer…</p> : null;
  const back = linked && (tab === "handlinger" || tab === "rapporter");
  const sourceSummary = obs && photo && seg && line && (
    <div className="space-y-1 break-words rounded-lg bg-muted p-3 text-sm [overflow-wrap:anywhere]">
      <p className="font-semibold">
        {seg.name} · {obs.feature_key} · {obs.created_at.slice(0, 10)}
      </p>
      <p>{obs.text}</p>
      <p>
        {obs.watercourse_observation_reviews ? "Fagligt godkendt" : "Afventer faglig gennemgang"} ·{" "}
        {line.source} · version {line.version}
      </p>
      <p>
        {photo.title} ·{" "}
        {overlay?.photo
          ? "GPS " + overlay.photo.map((x) => x.toFixed(6)).join(", ")
          : "GPS mangler"}{" "}
        · {photo.capturedAt ?? photo.localCaptureDate ?? "Optagetid ukendt"}
      </p>
      <details>
        <summary className="cursor-pointer py-2">Vis kilde-ID’er</summary>
        <p>Observation {obs.id}</p>
        <p>
          Linje {line.id} · Strækning {seg.id}
        </p>
        {obs.source_ids.map((id) => (
          <p key={id}>
            Foto {id}
            {!sources.some((p) => p.id === id) ? " · utilgængeligt" : ""}
          </p>
        ))}
      </details>
    </div>
  );
  return (
    <>
      {back && (
        <aside aria-label="Fra projektkortet" className="space-y-2 rounded-xl border bg-card p-3">
          <button className={button} onClick={() => onNavigate(reachDestination("livekort", ""))}>
            Tilbage til kortet{seg ? " · " + seg.name : ""}
          </button>
          {ready && task === job?.id ? (
            <>
              <p className="text-sm">
                {projectName} · {job?.title} · station {s.station} m · {s.month || "Alle måneder"}
              </p>
              {tab === "rapporter" ? (
                <>
                  <p className="font-medium">Rapportgrundlag fra kortet</p>
                  {sourceSummary}
                  {obs && job && (
                    <ReachEvidence
                      scope={scope}
                      actorId={actorId}
                      actionId={job.id}
                      observation={obs}
                      photos={sources}
                    />
                  )}
                  <p className="text-xs">
                    Valget er lokalt. Rapporten bruger kun egne gemte kilder.
                  </p>
                </>
              ) : (
                <button className={button} onClick={() => go("rapporter")}>
                  Åbn rapportgrundlag
                </button>
              )}
            </>
          ) : (
            <p role="status">
              {checking ? "Kontrollerer valg…" : "Valget matcher ikke længere den åbne opgave."}
            </p>
          )}
        </aside>
      )}
      <section
        hidden={!map}
        className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-5"
        aria-label="Sted og observation"
      >
        <h2 tabIndex={-1} ref={heading} className="scroll-mt-4 text-lg font-semibold">
          {projectName} · Vælg sted
        </h2>
        {form && <p className="text-sm">Luk registreringen for at skifte sted eller foto.</p>}
        <fieldset disabled={form} className="min-w-0 space-y-3">
          <div className="grid min-w-0 gap-3 text-sm sm:grid-cols-3">
            <label className="min-w-0">
              Centerlinje
              <select
                className={input}
                value={line?.id ?? ""}
                onChange={(e) => change(pickLine(e.target.value))}
              >
                <option value="">Vælg linjeversion</option>
                {lines.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version} · {v.source}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              Delstrækning
              <select
                className={input}
                value={seg?.id ?? ""}
                disabled={!line}
                onChange={(e) => change(pickSegment(s, e.target.value))}
              >
                <option value="">Vælg strækning</option>
                {line?.segments.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.fromM.toFixed(0)}-{v.toM.toFixed(0)} m
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              Registreringsmåned
              <select
                className={input}
                value={s.month}
                onChange={(e) => change(pickPeriod(s, e.target.value))}
              >
                <option value="">Alle måneder</option>
                {[
                  ...new Set(
                    (observations.data ?? [])
                      .filter(
                        (o) => belongsToScope(o, scope) && o.centerline_version_id === s.lineId,
                      )
                      .map((o) => o.created_at.slice(0, 7)),
                  ),
                ]
                  .sort()
                  .reverse()
                  .map((m) => (
                    <option key={m}>{m}</option>
                  ))}
              </select>
            </label>
          </div>
          {!lines.length && (
            <p role="status">
              {versions.data?.length
                ? "Ingen gyldig centerlinje til denne sag."
                : "Der er endnu ingen gemte centerlinjer."}
            </p>
          )}
          {line && (
            <>
              <p className="text-sm">
                Vælg et punkt på den blå linje eller angiv stationen i meter.
              </p>
              <ProjectGeometryMap
                geometry={geometry}
                projectName={projectName}
                reach={overlay}
                height={300}
              />
              <p className="text-xs text-muted-foreground">
                Grøn projektgrænse · Blå centerlinje · Mørkegrøn strækning · Orange station · Lilla
                foto-GPS
              </p>
              <p className="text-xs">
                EPSG:4326 · {line.source} · {line.created_at.slice(0, 10)} ·{" "}
                {line.length_m.toFixed(1)} m beregnet på kortet
              </p>
            </>
          )}
          {seg && (
            <>
              <div className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
                <label className="min-w-0">
                  Station på kortet (m)
                  <input
                    type="number"
                    step="any"
                    min={seg.fromM}
                    max={seg.toM}
                    className={input}
                    value={s.station}
                    onChange={(e) => change({ ...s, station: e.target.value })}
                  />
                </label>
                <label className="min-w-0">
                  Observation
                  <select
                    className={input}
                    value={obs?.id ?? ""}
                    onChange={(e) =>
                      change({ ...s, observationId: e.target.value, source: "", job: "" })
                    }
                  >
                    <option value="">Vælg observation</option>
                    {options.map((o) => (
                      <option value={o.id} key={o.id}>
                        {o.feature_key} · {o.created_at.slice(0, 10)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p role="status" className="text-sm">
                {overlay?.station
                  ? "Manuelt punkt " +
                    overlay.station.map((x) => x.toFixed(6)).join(", ") +
                    ". Fotoets GPS ændres ikke."
                  : "Angiv en station fra " + seg.fromM + " til " + seg.toM + " m."}{" "}
                {options.length === 0 ? "0 observationer i perioden." : ""}
              </p>
              {obs && (
                <>
                  <div className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
                    <label className="min-w-0">
                      Kildefoto
                      <select
                        className={input}
                        value={photo?.id ?? ""}
                        onChange={(e) =>
                          change({
                            ...s,
                            source: e.target.value,
                            job: sources.find((p) => p.id === e.target.value)?.actionId ?? "",
                          })
                        }
                      >
                        <option value="">Vælg foto</option>
                        {sources.map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.title}
                            {!p.coordinates ? " · GPS mangler" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="min-w-0">
                      Job i denne sag
                      <select
                        className={input}
                        disabled={!photo || !!jobs.error || checking}
                        value={job?.id ?? ""}
                        onChange={(e) => change({ ...s, job: e.target.value })}
                      >
                        <option value="">Vælg job</option>
                        {!jobs.error &&
                          eligibleJobs.map((j) => (
                            <option key={j.id} value={j.id}>
                              {j.title}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                  {sources.length === 0 && (
                    <p role="status">Observationens fotos er utilgængelige.</p>
                  )}
                  {jobs.isError && (
                    <p role="alert">Opgaverne kunne ikke åbnes. Kontrollér adgang til jobbet.</p>
                  )}
                  {sourceSummary}
                  <p className="text-xs">
                    Valget følger dig i denne sag. Det ændrer ikke den gemte plan eller en godkendt
                    aflevering.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={button + " bg-primary text-primary-foreground"}
                      disabled={!ready}
                      onClick={() => go("handlinger")}
                    >
                      Åbn job
                    </button>
                    <button className={button} disabled={!ready} onClick={() => go("rapporter")}>
                      Åbn rapportgrundlag
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </fieldset>
        {props.access === "edit" && (
          <>
            <button className={button} aria-expanded={form} onClick={() => setForm(!form)}>
              {form ? "Luk registrering" : "Registrér observation eller centerlinje"}
            </button>
            {form && (
              <WatercourseObservationPanel
                mapReturn={mapReturn}
                {...scope}
                actorId={actorId}
                canEdit
                place={
                  line && seg && photo && line.id === versions.data?.[0]?.id
                    ? {
                        version: line.id,
                        segment: seg.id,
                        photo: photo.id,
                        sha256: photo.sha256,
                        actionId: photo.actionId,
                      }
                    : undefined
                }
              />
            )}
          </>
        )}
      </section>
    </>
  );
}
