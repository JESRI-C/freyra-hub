import {
  atlasPhotoBasis,
  atlasSelection,
  hasCameraPosition,
  type AtlasViewState,
  type AtlasImageView,
} from "@/lib/atlas-navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { FieldPhotoPositionsPanel } from "./FieldPhotoPositionsPanel";
import { AtlasPhotoSource } from "./AtlasPhotoSource";
import { MapEditorMap } from "@/components/maps/MapEditorMap";
import type { DroneUploadMapPoint } from "@/services/monitoring/drone-upload-map-service";
import type { ProjectScope } from "@/services/project-workspace-service";
import type { ProjectMediaItem } from "@/lib/platform/media-types";
import type { ReportRevision } from "@/lib/report-document";
import { saveReportDocument } from "@/services/report-document-service";
import { buildReportImages } from "@/services/report-assets";
import { downloadReportFile } from "@/lib/report-export";
import {
  listPhotoAtlasSources,
  loadPhotoAtlas,
  importPhotoAtlas,
  listPhotoAtlasReviews,
  latestPhotoAtlasReviews,
  savePhotoAtlasReview,
} from "@/services/photo-atlas-service";
import {
  AtlasReviewSchema,
  atlasPositionLabel,
  atlasWatercourseLabel,
  parsePhotoAtlas,
  filterAtlasPhotos,
  initialAtlasReview,
  documentedPhotoComparison,
  photoDateLabel,
  photoAtlasError,
  safeSourceUrl,
  type AtlasPhoto,
  type AtlasReview,
  type PhotoAtlas,
} from "@/lib/photo-atlas";
import {
  atlasReportContent,
  buildPhotoAtlasHtml,
  downloadAtlasBlob,
} from "@/lib/photo-atlas-export";

const button =
  "min-h-11 max-w-full whitespace-normal rounded-lg border bg-card px-3 py-2 text-sm disabled:opacity-50";
const field =
  "mt-1 min-h-11 w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-base sm:text-sm";
type Props = {
  actorId?: string;
  initialView?: AtlasViewState;
  onRemember?: (view: AtlasViewState) => void;
  scope: ProjectScope;
  projectName: string;
  organizationName: string;
  purpose: string;
  canEdit: boolean;
  media: ProjectMediaItem[];
  mediaAvailable?: boolean;
};
export function ProjectPhotoAtlas(props: Props) {
  const { projectId, organizationId } = props.scope;
  const view = props.initialView;
  // The route also keys its memory by signed-in user. A second project may reuse the same photo IDs.
  return (
    <ScopedPhotoAtlas
      {...props}
      key={JSON.stringify([props.actorId, organizationId, projectId])}
      initialView={
        view?.organizationId === organizationId &&
        view.projectId === projectId &&
        view.actorId === props.actorId
          ? view
          : undefined
      }
    />
  );
}

function ScopedPhotoAtlas({
  actorId,
  initialView,
  onRemember,
  scope,
  projectName,
  organizationName,
  purpose,
  canEdit,
  media,
  mediaAvailable = true,
}: Props) {
  const cache = useQueryClient();
  const [positionsOpen, setPositionsOpen] = useState(false);
  const [requested, setSelected] = useState(initialView?.source ?? "");
  const [lastId, setLastId] = useState(initialView?.lastId ?? null);
  const [photoBasis, setPhotoBasis] = useState(initialView?.photoBasis ?? null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [missingLimit, setMissingLimit] = useState(initialView?.missingLimit ?? 24);
  const [missingOpen, setMissingOpen] = useState(initialView?.missingOpen ?? false);
  const [mapOpen, setMapOpen] = useState(initialView?.mapOpen ?? false);
  const [mapView, setMapView] = useState(initialView?.mapView ?? null);
  const [imageView, setImageView] = useState(initialView?.imageView ?? null);
  const mapPanel = useRef<HTMLDivElement>(null);
  const origin = useRef<"list" | "map" | "missing">("list");
  const missingButton = useRef<HTMLButtonElement>(null);
  const lastButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PhotoAtlas | null>(null);
  const [busy, setBusy] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState(initialView?.search ?? "");
  const [watercourse, setWatercourse] = useState(initialView?.watercourse ?? "");
  const [date, setDate] = useState(initialView?.date ?? "");
  const [section, setSection] = useState(initialView?.section ?? "");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [limit, setLimit] = useState(initialView?.limit ?? 24);
  const [report, setReport] = useState<ReportRevision | null>(null);
  const key = ["photo-atlas-sources", scope.organizationId, scope.projectId, actorId];
  const sources = useQuery({
    queryKey: key,
    queryFn: async () => {
      const rows = await listPhotoAtlasSources(scope);
      return rows.filter((row) => row.project_id === scope.projectId);
    },
    retry: false,
    gcTime: 0,
  });
  // Wait for the scoped source list before querying a remembered atlas.
  const selected =
    sources.isSuccess && sources.data.some((source) => source.id === requested) ? requested : "";
  const resetSelection = useCallback(() => {
    setActiveId(null);
    setPhotoBasis(null);
    setLastId(null);
    setFocusId(null);
    setImageView(null);
    setMapView(null);
    setMapOpen(false);
    setMissingOpen(false);
    setLimit(24);
    setMissingLimit(24);
  }, []);
  const resetFilters = useCallback(() => {
    resetSelection();
    setSearch("");
    setWatercourse("");
    setDate("");
    setSection("");
  }, [resetSelection]);
  useEffect(() => {
    if (!sources.isSuccess || sources.isFetching || selected) return;
    if (requested) {
      resetFilters();
      setReport(null);
      setMessage("Det tidligere fotoatlas er ikke længere tilgængeligt. Vælg et andet atlas.");
      return;
    }
    setSelected(sources.data[0]?.id ?? "");
  }, [sources.isSuccess, sources.isFetching, sources.data, requested, selected, resetFilters]);
  useEffect(() => {
    if (selected || (sources.isSuccess && !sources.data.length && !requested))
      onRemember?.({
        actorId,
        projectId: scope.projectId,
        organizationId: scope.organizationId,
        source: selected,
        search,
        watercourse,
        date,
        section,
        lastId,
        photoBasis,
        limit,
        missingLimit,
        missingOpen,
        imageView,
        mapView,
        mapOpen,
      });
  }, [
    actorId,
    scope.projectId,
    scope.organizationId,
    selected,
    requested,
    sources.isSuccess,
    sources.data,
    search,
    watercourse,
    date,
    section,
    lastId,
    photoBasis,
    limit,
    missingLimit,
    missingOpen,
    imageView,
    mapView,
    mapOpen,
    onRemember,
  ]);
  const atlasKey = useMemo(
    () => ["photo-atlas", scope.organizationId, scope.projectId, selected, actorId],
    [scope.organizationId, scope.projectId, selected, actorId],
  );
  const atlas = useQuery({
    queryKey: atlasKey,
    queryFn: async ({ signal }) => {
      const data = await loadPhotoAtlas(scope, selected);
      signal.throwIfAborted();
      if (data.evidenceId !== selected) throw new Error("Fotoatlassets kilde er skiftet.");
      return data;
    },
    enabled: !!selected && mediaAvailable && !sources.isFetching,
    retry: false,
    gcTime: 0,
    staleTime: 60000,
  });
  useEffect(() => {
    if (!mediaAvailable) void cache.cancelQueries({ queryKey: atlasKey, exact: true });
  }, [mediaAvailable, cache, atlasKey]);
  const reviewKey = [
    "photo-atlas-reviews",
    scope.organizationId,
    scope.projectId,
    selected,
    actorId,
  ];
  const records = useQuery({
    queryKey: reviewKey,
    queryFn: () => listPhotoAtlasReviews(scope, selected),
    enabled: !!selected,
  });
  const reviews = useMemo(
    () => latestPhotoAtlasReviews(records.data ?? [], selected),
    [records.data, selected],
  );
  const photos = useMemo(
    () => (atlas.isSuccess && selected ? atlas.data.photos : []),
    [atlas.isSuccess, atlas.data, selected],
  );
  const identify = useCallback(
    (id: string) => {
      const photo = photos.find((p) => p.id === id);
      const review = reviews.get(id)?.review;
      return photo && atlas.data
        ? atlasPhotoBasis(
            photo,
            atlas.data.checksum,
            media,
            scope.projectId,
            review?.reach,
            review?.subjectPosition,
          )
        : null;
    },
    [photos, atlas.data, media, scope.projectId, reviews],
  );
  const changed = Boolean(
    lastId &&
    mediaAvailable &&
    atlas.isSuccess &&
    records.isSuccess &&
    !records.isFetching &&
    !atlas.isFetching &&
    identify(lastId) !== photoBasis,
  );
  const sourceChanged = useCallback(() => {
    resetSelection();
    setReport(null);
    setMessage("Billedets sted, version eller adgang er ændret. Vælg fotoet igen.");
  }, [resetSelection]);
  useEffect(() => {
    if (changed || (lastId && (sources.isError || atlas.isError))) sourceChanged();
  }, [changed, lastId, sources.isError, atlas.isError, sourceChanged]);
  const showPhotos = mediaAvailable && !sources.isFetching && !atlas.isFetching && !changed;
  const filtered = useMemo(
    () =>
      filterAtlasPhotos(
        photos.map((p) => {
          const r = reviews.get(p.id)?.review;
          return r
            ? {
                ...p,
                observation: r.observation,
                vegetation: r.vegetation,
                species: r.species ? [r.species] : [],
              }
            : p;
        }),
        { search, watercourse, date, section },
      ),
    [photos, reviews, search, watercourse, date, section],
  );
  const cursor = useMemo(() => atlasSelection(filtered, lastId), [filtered, lastId]);
  const selectPhoto = useCallback(
    (id: string) => {
      if (!showPhotos) return;
      setPhotoBasis(identify(id));
      setLastId(id);
      setActiveId(id);
    },
    [showPhotos, identify],
  );
  // Leaflet binds this handler to the markers. Keep them mounted while the parent remembers a pan.
  const mapSelection = useRef(selectPhoto);
  useLayoutEffect(() => {
    mapSelection.current = selectPhoto;
  }, [selectPhoto]);
  const openMapPhoto = useCallback((id: string) => {
    origin.current = "map";
    mapSelection.current(id);
  }, []);
  function openPhoto(id: string, from: "list" | "missing" = "list") {
    origin.current = from;
    selectPhoto(id);
  }
  function returnToPhoto(view: AtlasImageView) {
    setImageView(view);
    setActiveId(null);
    setLimit((size) => Math.max(size, cursor.visibleLimit));
    setFocusId(lastId);
  }
  useEffect(() => {
    if (!focusId || activeId) return;
    const frame = requestAnimationFrame(() => {
      const source =
        origin.current === "map" && filtered.some((p) => p.id === focusId && hasCameraPosition(p))
          ? mapPanel.current
          : origin.current === "missing"
            ? missingButton.current
            : null;
      const target = source ?? lastButton.current ?? summary.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
      setFocusId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusId, activeId, limit, filtered]);
  const points = useMemo<DroneUploadMapPoint[]>(
    () =>
      filtered.filter(hasCameraPosition).map((p) => ({
        uploadId: p.id,
        projectId: scope.projectId,
        fileName: `${p.id} · ${p.filename}`,
        coordinates: { lat: p.lat, lng: p.lon },
        capturedAt: p.time ?? p.date ?? "",
        capturedAtLabel: photoDateLabel(p),
        cameraLabel: p.camera || undefined,
        directionDeg: p.yaw ?? undefined,
        uploadStatus: "imported_reference",
        positionTrust: "raw_unvalidated",
        positionNotice: "Importeret kamera-GPS; motivposition og tilknytning skal kontrolleres.",
      })),
    [filtered, scope.projectId],
  );
  const active = changed ? undefined : photos.find((p) => p.id === activeId);
  const activeReview = active ? reviews.get(active.id) : undefined;
  async function run(label: string, action: () => Promise<void>) {
    if (!mediaAvailable) {
      setError("Sagens mediegrundlag skal kontrolleres, før du fortsætter. Din kladde er bevaret.");
      return;
    }
    setBusy(label);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (e) {
      setError(photoAtlasError(e));
    } finally {
      setBusy("");
      setUploadProgress(null);
    }
  }
  async function saveReport() {
    if (!mediaAvailable)
      throw new Error("Sagens mediegrundlag skal kontrolleres før rapporten kan samles.");
    if (!atlas.data) throw new Error("Vælg et indlæst fotoatlas.");
    if (!canEdit) throw new Error("Du har læseadgang. En projektmedarbejder skal gemme rapporten.");
    if (records.isPending || records.error)
      throw new Error("Fotogennemgangen skal være indlæst uden fejl før rapporten kan samles.");
    const revision = await saveReportDocument({
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      reportId: report?.report_id ?? null,
      expectedVersion: report?.version ?? 0,
      status: "draft",
      content: atlasReportContent({
        atlas: atlas.data,
        photos: filtered,
        reviews,
        projectName,
        organizationName,
        purpose,
      }),
    });
    setReport(revision);
    return revision;
  }
  return (
    <section
      aria-label="Projektets fotoatlas og baseline"
      className="min-w-0 space-y-4 rounded-xl border bg-card p-3 sm:p-5 [overflow-wrap:anywhere]"
    >
      <div>
        <h2 className="text-xl font-semibold">Fotoatlas og baseline</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Organisation: {organizationName} · Projekt: {projectName}. Et vandløb er en geografisk
          reference; en delstrækning skal afgrænses særskilt.
        </p>
      </div>
      {!mediaAvailable && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          Sagens medieoversigt afventer kontrol. Åbne kladder bevares; gemning og eksport afventer
          kontrollen.
        </p>
      )}
      <button type="button" className={button} onClick={() => setPositionsOpen(!positionsOpen)}>
        {positionsOpen ? "Luk placeringshistorik" : "Feltfotos – placering og historik"}
      </button>
      {positionsOpen && <FieldPhotoPositionsPanel key={scope.projectId} scope={scope} />}
      {error && (
        <p role="alert" className="rounded-lg border border-destructive p-3 text-sm">
          {error}
        </p>
      )}
      {(sources.error || atlas.error || records.error) && (
        <p role="alert" className="text-sm text-destructive">
          {(sources.error ?? atlas.error ?? records.error)?.message}
        </p>
      )}
      {busy && (
        <p role="status">
          {busy}… {uploadProgress !== null ? `Upload ${uploadProgress} %. ` : ""}Behold siden åben.
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {canEdit && (
        <button
          type="button"
          className={button}
          disabled={!mediaAvailable || !!busy || !media.length}
          onClick={() =>
            void run("Bygger fotoatlas fra originaler", async () => {
              const { atlasFromProjectOriginals } =
                await import("@/services/photo-atlas-originals");
              const built = await atlasFromProjectOriginals(
                media,
                scope.projectId,
                projectName,
                (done, total) => setBusy(`Læser originaler ${done}/${total}`),
              );
              const file = new File(
                [
                  JSON.stringify({
                    title: built.title,
                    version: built.version,
                    method: built.method,
                    photos: built.photos,
                  }),
                ],
                "projekt-originalfotos.json",
                { type: "application/json" },
              );
              const result = await importPhotoAtlas(scope, file, (p) =>
                setUploadProgress(Math.round(p)),
              );
              await cache.invalidateQueries({ queryKey: key });
              resetFilters();
              setReport(null);
              setSelected(result.id);
              setMessage(
                "Fotoatlasset er gemt. Originalernes metadata og kontrolsummer er bevaret; vandløb og strækning skal gennemgås.",
              );
            })
          }
        >
          Byg fotoatlas fra sagens originaler
        </button>
      )}
      {canEdit ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">
            Indlæs fotoatlas, fotoregister eller baselinedata
          </summary>
          <p className="my-2 text-sm text-muted-foreground">
            Vælg et HTML-fotoatlas, et fotoregister eller en baseline i JSON-format. Et register
            uden indlejrede billeder viser kamerapositioner, observationer og kildehenvisninger.
          </p>
          <label className="block text-sm">
            Importér fotoatlas, fotoregister eller baseline
            <input
              type="file"
              accept=".html,.htm,.json"
              disabled={!mediaAvailable || !!busy}
              className="mt-1 block w-full"
              onChange={(e) => {
                const candidate = e.target.files?.[0];
                setFile(null);
                setPreview(null);
                setError("");
                if (!candidate) return;
                void run("Kontrollerer filen", async () => {
                  if (candidate.size > 100 * 1024 * 1024)
                    throw new Error("Filen overstiger 100 MB.");
                  const parsed = parsePhotoAtlas(await candidate.text(), candidate.name);
                  setFile(candidate);
                  setPreview(parsed);
                });
              }}
            />
          </label>
          {preview && (
            <div className="mt-3 space-y-2">
              <p>
                {preview.photos.length} fotos ·{" "}
                {[...new Set(preview.photos.map(atlasWatercourseLabel))].join(", ")}. Gemmes kun på{" "}
                {projectName}.
              </p>
              <button
                type="button"
                className={button}
                disabled={!mediaAvailable || !!busy || !file}
                onClick={() =>
                  void run("Gemmer fotoatlasset", async () => {
                    setUploadProgress(0);
                    const result = await importPhotoAtlas(scope, file!, (percentage) =>
                      setUploadProgress(Math.round(percentage)),
                    );
                    setUploadProgress(null);
                    await cache.invalidateQueries({ queryKey: key });
                    resetFilters();
                    setReport(null);
                    setSelected(result.id);
                    setFile(null);
                    setPreview(null);
                    setMessage(
                      "Fotoatlasset er gemt på den valgte sag. Originalreferencer og usikkerheder er bevaret.",
                    );
                  })
                }
              >
                Gem fotoatlasset på projektet
              </button>
            </div>
          )}
        </details>
      ) : (
        <p className="text-sm text-muted-foreground">
          Du har læseadgang. En projektmedarbejder kan tilføje billeder og ændre vurderinger.
        </p>
      )}
      {sources.isError ? (
        <button type="button" className={button} onClick={() => void sources.refetch()}>
          Hent listen igen
        </button>
      ) : sources.isPending ? (
        <p>Indlæser fotoatlas…</p>
      ) : !sources.data?.length ? (
        <p className="rounded-lg border border-dashed p-4">
          Der er endnu ikke tilknyttet et fotoatlas. Upload originalfotos nedenfor, eller indlæs et
          eksisterende HTML-atlas/baselinedatasæt. Ingen billeder eller målinger er opfundet.
        </p>
      ) : (
        <>
          <label className="block text-sm">
            Gemte fotoatlas og baselines
            <select
              className={field}
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setReport(null);
                setActiveId(null);
                resetFilters();
              }}
            >
              {!selected && (
                <option value="" disabled>
                  Vælg fotoatlas
                </option>
              )}
              {sources.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} · {new Date(s.created_at).toLocaleDateString("da-DK")}
                </option>
              ))}
            </select>
          </label>
          {!selected ? null : atlas.isError ? (
            <button type="button" className={button} onClick={() => void atlas.refetch()}>
              Hent fotoatlas igen
            </button>
          ) : atlas.isPending ? (
            <p role="status">Indlæser det private billedgrundlag…</p>
          ) : (
            atlas.data && (
              <>
                <p className="text-xs text-muted-foreground">
                  {atlas.data.method} Kamera-GPS og motivplacering holdes adskilt. Illustrationer er
                  ikke originalfiler. Optagedato er ikke skæredato. Importfilens SHA-256:{" "}
                  <span className="break-all">{atlas.data.checksum}</span>.
                </p>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <label className="text-sm">
                    Søg i fotoatlas
                    <input
                      type="search"
                      className={field}
                      value={search}
                      onChange={(e) => {
                        resetSelection();
                        setSearch(e.target.value);
                      }}
                      placeholder="Foto-ID, filnavn, beskrivelse eller artsbud"
                    />
                  </label>
                  <label className="text-sm">
                    Vandløb
                    <select
                      className={field}
                      value={watercourse}
                      onChange={(e) => {
                        resetSelection();
                        setWatercourse(e.target.value);
                      }}
                    >
                      <option value="">Alle vandløb</option>
                      {[...new Set(photos.map((p) => p.watercourse).filter(Boolean))]
                        .sort()
                        .map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    Optagedato
                    <select
                      className={field}
                      value={date}
                      onChange={(e) => {
                        resetSelection();
                        setDate(e.target.value);
                      }}
                    >
                      <option value="">Alle optagedatoer</option>
                      {[...new Set(photos.map((p) => p.date).filter((v): v is string => !!v))]
                        .sort()
                        .map((v) => (
                          <option key={v} value={v}>
                            {v.split("-").reverse().join(".")}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    Billedgruppe
                    <select
                      className={field}
                      value={section}
                      onChange={(e) => {
                        resetSelection();
                        setSection(e.target.value);
                      }}
                    >
                      <option value="">Alle billedgrupper</option>
                      {[...new Set(photos.map((p) => p.section_id).filter(Boolean))]
                        .sort()
                        .map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                    </select>
                  </label>
                </div>
                <div ref={summary} tabIndex={-1} className="space-y-2 rounded-xl border p-3">
                  <p role="status" aria-live="polite">
                    {filtered.length} af {photos.length} fotos · {cursor.located} med kamera-GPS ·{" "}
                    {cursor.missing.length} uden placering
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {filtered.filter((p) => p.image).length} med illustration. Billedgrupper er ikke
                    nødvendigvis geografiske delstrækninger.
                  </p>
                  {lastId && cursor.index >= 0 && (
                    <button type="button" className={button} onClick={() => openPhoto(lastId)}>
                      Fortsæt ved {lastId} · {cursor.index + 1} af {cursor.count}
                    </button>
                  )}
                  {lastId && cursor.index === -1 && !records.isFetching && (
                    <p role="status">Det seneste foto er ikke i udvalget. Kontrollér filtrene.</p>
                  )}
                  <button type="button" className={button} onClick={resetFilters}>
                    Nulstil udvalg
                  </button>
                </div>
                {cursor.missing.length > 0 && (
                  <details
                    open={missingOpen}
                    onToggle={(e) => setMissingOpen(e.currentTarget.open)}
                    className="rounded-lg border p-3"
                  >
                    <summary className="min-h-11 cursor-pointer py-2 font-medium">
                      Uden kameraposition ({cursor.missing.length})
                    </summary>
                    <p className="text-sm">Med i udvalget og udeladt fra kortet.</p>
                    <ul>
                      {cursor.missing.slice(0, missingLimit).map((photo) => (
                        <li key={photo.id}>
                          <button
                            type="button"
                            className={button}
                            ref={photo.id === lastId ? missingButton : undefined}
                            aria-current={photo.id === lastId ? "true" : undefined}
                            onClick={() => openPhoto(photo.id, "missing")}
                          >
                            {photo.id} · {photoDateLabel(photo)}
                          </button>
                        </li>
                      ))}
                    </ul>
                    {cursor.missing.length > missingLimit && (
                      <button
                        type="button"
                        className={button}
                        onClick={() => setMissingLimit(missingLimit + 24)}
                      >
                        Vis flere uden placering
                      </button>
                    )}
                  </details>
                )}
                <details
                  open={mapOpen}
                  onToggle={(e) => setMapOpen(e.currentTarget.open)}
                  className="rounded-lg border p-3"
                >
                  <summary className="cursor-pointer font-medium">
                    Kort over kamerapositioner
                  </summary>
                  {mapOpen &&
                    (points.length ? (
                      <div
                        ref={mapPanel}
                        role="group"
                        aria-label="Kort over kamerapositioner"
                        tabIndex={-1}
                        className="focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <p className="my-2 text-sm text-muted-foreground">
                          {points.length} registrerede kamerapositioner. Klik et punkt for at åbne
                          fotoet. Kortbaggrunden er en ekstern mosaik med egen, eventuelt ukendt
                          optagedato; punkterne er ikke målfaste fotodækningsflader.
                        </p>
                        <MapEditorMap
                          projectId={scope.projectId}
                          projectName={projectName}
                          lat={mapView?.lat ?? points[0].coordinates.lat}
                          lng={mapView?.lng ?? points[0].coordinates.lng}
                          initialZoom={mapView?.zoom}
                          onViewportChange={setMapView}
                          droneUploadPoints={points}
                          showSensors={false}
                          showParagraph3={false}
                          showWatercourses={false}
                          showDroneUploads
                          fitDroneUploads={!mapView}
                          onDronePhotoClick={openMapPhoto}
                          selectedDronePhotoId={lastId}
                          height={420}
                        />
                      </div>
                    ) : (
                      <p>Kamerapositioner mangler. Der tegnes ikke opfundne punkter.</p>
                    ))}
                </details>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={button}
                    disabled={
                      !showPhotos ||
                      !!busy ||
                      !filtered.length ||
                      records.isPending ||
                      !!records.error
                    }
                    onClick={() => {
                      const data = { ...atlas.data!, photos: filtered };
                      downloadAtlasBlob(
                        new Blob([buildPhotoAtlasHtml(data, reviews, projectName)], {
                          type: "text/html;charset=utf-8",
                        }),
                        "freyra-fotoatlas.html",
                      );
                    }}
                  >
                    Hent søgbart HTML-fotoatlas
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={
                      !showPhotos ||
                      !!busy ||
                      !filtered.length ||
                      records.isPending ||
                      !!records.error
                    }
                    onClick={() =>
                      downloadAtlasBlob(
                        new Blob(
                          [
                            JSON.stringify(
                              {
                                title: projectName,
                                version: new Date().toISOString(),
                                method: atlas.data!.method,
                                image_count: filtered.length,
                                observations: filtered.map(({ image, ...p }) => ({
                                  ...p,
                                  review: reviews.get(p.id)?.review ?? null,
                                  illustrationIncluded: !!image,
                                })),
                              },
                              null,
                              2,
                            ),
                          ],
                          { type: "application/json" },
                        ),
                        "freyra-fotobaseline.json",
                      )
                    }
                  >
                    Hent fotobaseline som JSON
                  </button>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        className={button}
                        disabled={
                          !showPhotos ||
                          !!busy ||
                          !filtered.length ||
                          records.isPending ||
                          !!records.error
                        }
                        onClick={() =>
                          void run("Gemmer rapportkladden", async () => {
                            const revision = await saveReport();
                            setMessage(
                              `Rapportkladde version ${revision.version} er gemt. Faglig godkendelse afventer.`,
                            );
                          })
                        }
                      >
                        Gem rapportkladde fra fotoatlasset
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={
                          !showPhotos ||
                          !!busy ||
                          !filtered.length ||
                          records.isPending ||
                          !!records.error
                        }
                        onClick={() =>
                          void run("Samler PDF med kort og fotoatlas", async () => {
                            const revision = await saveReport();
                            const images = await buildReportImages(revision);
                            await downloadReportFile(revision, "pdf", images);
                            setMessage(
                              "PDF er eksporteret som kladde med kilder og faglige begrænsninger.",
                            );
                          })
                        }
                      >
                        Eksporter rapport og fotoatlas som PDF
                      </button>
                    </>
                  )}
                  {report && (
                    <Link
                      className={button}
                      to="/app/reports/preview"
                      search={{ report: report.report_id }}
                    >
                      Åbn gemt rapport
                    </Link>
                  )}
                  <Link className={button} to="/app/reports">
                    Rapportbibliotek
                  </Link>
                </div>
                {!filtered.length ? (
                  <p className="rounded-lg border border-dashed p-4">
                    Ingen fotos matcher filtrene. Fjern et filter eller søg på foto-ID.
                  </p>
                ) : (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                      {filtered.slice(0, limit).map((p) => (
                        <button
                          type="button"
                          key={p.id}
                          className="overflow-hidden rounded-xl border bg-card text-left hover:shadow-md aria-[current=true]:ring-2 aria-[current=true]:ring-primary focus-visible:outline-2"
                          ref={p.id === lastId ? lastButton : undefined}
                          aria-current={p.id === lastId ? "true" : undefined}
                          onClick={() => openPhoto(p.id)}
                        >
                          {!showPhotos ? (
                            <span className="block p-3 text-sm">Afventer kontrol af billedet</span>
                          ) : p.image ? (
                            <img
                              src={p.image}
                              alt={p.observation || p.filename}
                              loading="lazy"
                              className="aspect-video w-full object-cover"
                            />
                          ) : (
                            <div className="grid aspect-video place-items-center bg-muted text-sm">
                              Billedfil mangler · kildehenvisning foreligger
                            </div>
                          )}
                          <div className="space-y-2 p-3">
                            <h3 className="font-semibold">
                              {p.id} · {p.filename}
                            </h3>
                            <p className="text-xs text-muted-foreground">
                              {atlasWatercourseLabel(p)} · {photoDateLabel(p)}
                            </p>
                            <p className="text-sm line-clamp-3">
                              {p.observation || "Observation mangler."}
                            </p>
                            <p className="text-xs">
                              {reviews.get(p.id)?.review.speciesStatus === "field_confirmed"
                                ? "Brugerregistreret feltbekræftelse – se dokumentation"
                                : "Artsbud kræver relevant kontrol"}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                    {filtered.length > limit && (
                      <button type="button" className={button} onClick={() => setLimit(limit + 24)}>
                        Vis flere fotos ({filtered.length - limit} tilbage)
                      </button>
                    )}
                  </>
                )}
              </>
            )
          )}
        </>
      )}
      {active && (
        <AtlasPhotoDialog
          key={JSON.stringify([selected, active.id, activeReview?.entry.version ?? 0])}
          actorId={actorId}
          projectName={projectName}
          scope={scope}
          onSourceChanged={sourceChanged}
          photo={active}
          photos={photos}
          cursor={cursor}
          initial={activeReview?.review ?? initialAtlasReview(active)}
          media={media}
          mediaAvailable={showPhotos}
          canEdit={canEdit && !records.isPending && !records.error}
          version={activeReview?.entry.version ?? 0}
          savedAt={activeReview?.entry.created_at}
          onClose={returnToPhoto}
          initialView={imageView?.id === active.id ? imageView : null}
          onNavigate={selectPhoto}
          onSave={async (review, view) => {
            if (!mediaAvailable)
              throw new Error(
                "Sagens mediegrundlag skal kontrolleres før gennemgangen kan gemmes.",
              );
            await savePhotoAtlasReview(scope, selected, active.id, review, activeReview?.entry);
            await cache.invalidateQueries({ queryKey: reviewKey });
            returnToPhoto(view);
            setMessage("Fotogennemgangen er gemt som en ny version i projektets revisionsspor.");
          }}
        />
      )}
    </section>
  );
}

const reviewFields: { key: keyof AtlasReview; label: string; type?: "date" }[] = [
  { key: "observation", label: "Synligt på fotoet" },
  { key: "vegetation", label: "Vegetationstyper" },
  { key: "species", label: "Artsbud eller kontrollerede arter" },
  { key: "confirmationEvidence", label: "Dokumentation for artskontrol og metode" },
  { key: "reviewer", label: "Navn og faglig rolle" },
  { key: "reach", label: "Kontrolleret delstrækning eller stedreference" },
  { key: "subjectPosition", label: "Motivets placering og usikkerhed – adskilt fra kamera-GPS" },
  { key: "closePhotoIds", label: "Foto-ID’er for nærfotos" },
  { key: "access", label: "Synlige adgangsforhold og praktiske udfordringer" },
  { key: "natureConcerns", label: "Naturhensyn og nødvendige afklaringer" },
  { key: "workDate", label: "Dokumenteret arbejdsdato", type: "date" },
  { key: "workEvidence", label: "Dateret driftsregistrering og arbejdsgrænse" },
  { key: "workPhotoIds", label: "Foto-ID’er fra udførelsen" },
  { key: "planting", label: "Planteforslag, arter og stedbunden placering" },
  { key: "plantingDate", label: "Dato for dokumenteret plantning", type: "date" },
  { key: "plantingEvidence", label: "Dokumentation for udført plantning" },
  { key: "followup", label: "Pleje, efterplantning og senere opfølgning" },
  { key: "samePlaceEvidence", label: "Samme sted – pejlemærker og sammenlignelighed" },
];
function AtlasPhotoDialog({
  actorId,
  scope,
  projectName,
  onSourceChanged,
  photo,
  photos,
  cursor,
  initial,
  media,
  mediaAvailable,
  canEdit,
  version,
  savedAt,
  initialView,
  onClose,
  onSave,
  onNavigate,
}: {
  actorId?: string;
  scope: ProjectScope;
  projectName: string;
  onSourceChanged: () => void;
  photo: AtlasPhoto;
  photos: AtlasPhoto[];
  cursor: ReturnType<typeof atlasSelection>;
  initial: AtlasReview;
  media: ProjectMediaItem[];
  mediaAvailable: boolean;
  canEdit: boolean;
  version: number;
  savedAt?: string;
  initialView: AtlasImageView | null;
  onClose: (view: AtlasImageView) => void;
  onNavigate: (id: string) => void;
  onSave: (review: AtlasReview, view: AtlasImageView) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [zoom, setZoom] = useState(initialView?.zoom ?? 1);
  const imageScroll = useRef<HTMLDivElement>(null);
  function currentView(): AtlasImageView {
    return {
      id: photo.id,
      zoom,
      top: imageScroll.current?.scrollTop ?? 0,
      left: imageScroll.current?.scrollLeft ?? 0,
    };
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const comparisonPhoto = photos.find((p) => p.id === draft.comparisonPhotoId);
  const comparison = comparisonPhoto
    ? documentedPhotoComparison(photo, comparisonPhoto, draft)
    : null;
  const { previous, next } = cursor;
  const source = safeSourceUrl(photo.source);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose(currentView());
      }}
    >
      <DialogContent className="max-h-[95dvh] max-w-[95vw] overflow-y-auto sm:max-w-[1400px]">
        <DialogTitle>
          {photo.id} · {photo.filename}
        </DialogTitle>
        <DialogDescription>
          {atlasWatercourseLabel(photo)} · {photoDateLabel(photo)}. Originalerne ændres ikke ved
          redigering af beskrivelsen.
        </DialogDescription>
        {atlasPositionLabel(photo) && (
          <p className="text-sm">
            {atlasPositionLabel(photo)}
            {photo.distance_m != null &&
              ` · Afstand fra kamera til vandløbslinje: ${photo.distance_m.toLocaleString("da-DK")} m`}
          </p>
        )}
        {photo.field_precautions && (
          <p className="text-sm">Felthensyn · {photo.field_precautions}</p>
        )}
        {photo.source_review && (
          <p className="text-sm">Gennemgang angivet i kilden · {photo.source_review}</p>
        )}
        {!mediaAvailable && (
          <p role="status" className="rounded-lg border p-3 text-sm">
            Sagens medieoversigt afventer kontrol. Din åbne vurdering er bevaret. Gemning og
            originalhenvisninger bliver tilgængelige efter kontrollen.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <span role="status" className="text-sm">
            {cursor.index < 0
              ? "Fotoet er ikke længere i udvalget"
              : `Foto ${cursor.index + 1} af ${cursor.count} i udvalget`}
          </span>
          <button
            type="button"
            className={button}
            disabled={busy || !previous}
            onClick={() => previous && onNavigate(previous)}
          >
            Forrige foto
          </button>
          <button
            type="button"
            className={button}
            disabled={busy || !next}
            onClick={() => next && onNavigate(next)}
          >
            Næste foto
          </button>
          <label className="flex items-center gap-2 text-sm">
            Zoom
            <input
              aria-label="Billedzoom"
              type="range"
              min={1}
              max={4}
              step={0.25}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
            <span>{Math.round(zoom * 100)} %</span>
          </label>
        </div>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="min-w-0 space-y-3">
            <div ref={imageScroll} className="max-h-[65vh] overflow-auto rounded-lg bg-black/90">
              {!mediaAvailable ? (
                <p className="p-6 text-white">Afventer kontrol af billedet</p>
              ) : photo.image ? (
                <img
                  src={photo.image}
                  onLoad={() => {
                    if (!initialView || !imageScroll.current) return;
                    imageScroll.current.scrollLeft = initialView.left;
                    imageScroll.current.scrollTop = initialView.top;
                  }}
                  alt={draft.observation || photo.filename}
                  style={{ width: `${zoom * 100}%`, maxWidth: "none" }}
                />
              ) : (
                <p className="p-6 text-white">
                  Der er ikke indlejret en billedfil. Upload originalfoto eller indlæs
                  HTML-fotoatlasset med illustrationer.
                </p>
              )}
            </div>
            <p className="text-sm">
              Kameraposition:{" "}
              {photo.lat != null && photo.lon != null
                ? `${photo.lat.toFixed(6)}, ${photo.lon.toFixed(6)}`
                : "Mangler"}
              . Motivplacering: {draft.subjectPosition || "Ikke registreret"}. Kamera:{" "}
              {photo.camera || "Ikke oplyst"}.
            </p>
            <p className="break-all text-xs text-muted-foreground">
              Originalens registrerede SHA-256: {photo.sha256 || "Mangler"}. Denne import har ikke
              hentet/verificeret originalfilen; illustrationen erstatter den ikke.
            </p>
            {mediaAvailable && (
              <AtlasPhotoSource
                actorId={actorId}
                scope={scope}
                projectName={projectName}
                photo={photo}
                media={media}
                onChanged={onSourceChanged}
              />
            )}
            {source && mediaAvailable && (
              <a
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-primary underline"
              >
                Åbn originalens kildehenvisning
              </a>
            )}
            <label className="block text-sm">
              Sammenlign med en anden optagelse fra hele atlasset
              <select
                className={field}
                value={draft.comparisonPhotoId}
                disabled={!canEdit || !mediaAvailable}
                onChange={(e) => setDraft({ ...draft, comparisonPhotoId: e.target.value })}
              >
                <option value="">Vælg et andet foto</option>
                {photos
                  .filter((p) => p.id !== photo.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id} · {p.filename} · {p.date ?? "Dato mangler"}
                    </option>
                  ))}
              </select>
            </label>
            {comparisonPhoto && (
              <div className="space-y-2 rounded-lg border p-3">
                <h3 className="font-semibold">
                  {comparison?.documented
                    ? "Dokumenteret før/efter-relation"
                    : "To optagelser – indsatsrelation ikke dokumenteret"}
                </h3>
                <p className="text-sm">
                  {comparison?.reason} Kameraafstand, retning, lys og synligt motiv skal vurderes
                  før en ændring tolkes som effekt.
                </p>
                <p className="text-sm">
                  {photo.id}: {photoDateLabel(photo)} · {comparisonPhoto.id}:{" "}
                  {photoDateLabel(comparisonPhoto)}
                </p>
                {mediaAvailable && comparisonPhoto.image && (
                  <img
                    src={comparisonPhoto.image}
                    alt={comparisonPhoto.observation || comparisonPhoto.filename}
                    className="w-full rounded"
                  />
                )}
              </div>
            )}
            {mediaAvailable && media.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm">
                  Originaler og nærfotos på sagen
                </summary>
                <ul className="mt-2 space-y-1 text-xs">
                  {media.map((m) => (
                    <li key={m.id}>
                      {m.id} · {m.title}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!canEdit || !mediaAvailable || busy) return;
              setError("");
              setBusy(true);
              void (async () => {
                try {
                  await onSave(AtlasReviewSchema.parse(draft), currentView());
                } catch (err) {
                  setError(photoAtlasError(err));
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            <p className="text-xs text-muted-foreground">
              {version
                ? `Gemt vurdering version ${version} · ${new Date(savedAt!).toLocaleString("da-DK")}`
                : "Ingen gemt faglig vurdering. Importerede beskrivelser og artsbud er ikke en godkendelse."}
            </p>
            <label className="block text-sm">
              Status for artsbestemmelse
              <select
                className={field}
                disabled={!canEdit || !mediaAvailable || busy}
                value={draft.speciesStatus}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    speciesStatus: e.target.value as AtlasReview["speciesStatus"],
                  })
                }
              >
                <option value="not_assessed">Ikke vurderet</option>
                <option value="suggestion">Foreløbigt artsbud</option>
                <option value="field_confirmed">Bekræftet ved relevant feltkontrol</option>
              </select>
            </label>
            {reviewFields.map((f) => (
              <label className="block text-sm" key={f.key}>
                {f.label}
                {f.type === "date" ? (
                  <input
                    type="date"
                    className={field}
                    value={draft[f.key]}
                    disabled={!canEdit || !mediaAvailable || busy}
                    onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                  />
                ) : (
                  <textarea
                    className={field}
                    rows={f.key === "observation" ? 3 : 2}
                    value={draft[f.key]}
                    maxLength={4000}
                    disabled={!canEdit || !mediaAvailable || busy}
                    onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                  />
                )}
              </label>
            ))}
            <label className="block text-sm">
              Status for beplantning
              <select
                className={field}
                disabled={!canEdit || !mediaAvailable || busy}
                value={draft.plantingStatus}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    plantingStatus: e.target.value as AtlasReview["plantingStatus"],
                  })
                }
              >
                <option value="proposal">Forslag – faglig afklaring afventer</option>
                <option value="documented_execution">Udført plantning med dokumentation</option>
              </select>
            </label>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {canEdit ? (
              <button type="submit" className={button} disabled={!mediaAvailable || busy}>
                {busy ? "Gemmer…" : "Gem fotogennemgang som ny version"}
              </button>
            ) : (
              <p className="text-sm">Du har læseadgang. Vurderinger kan ikke ændres.</p>
            )}
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
