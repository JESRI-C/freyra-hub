import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin, CheckCircle2, AlertCircle, X } from "lucide-react";
import { PageHeader, Card, CardHeader, Pill } from "@/components/ui-bits";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { MapEditorMap } from "@/components/maps/MapEditorMap";
import { SpeciesIdentifier } from "@/components/nature/SpeciesIdentifier";
import { useMapEditor } from "@/hooks/useMapEditor";
import { useNdvi } from "@/hooks/useNdvi";
import { useFullAnalysis } from "@/hooks/useFullAnalysis";
import { useAuth } from "@/lib/auth";
import { getProjects } from "@/services/projects-service";
import { getProjectGeoJSON } from "@/services/geospatial-service";
import {
  getDroneUploadMapOverview,
  type DroneUploadMapPoint,
} from "@/services/monitoring/drone-upload-map-service";
import { ZONE_TYPE_LABELS, type Zone, type ZoneType } from "@/services/zones-service";
import {
  buildMetricsCsv,
  buildZonesCsv,
  downloadGeoJSON,
  downloadProjectCsv,
} from "@/services/export-service";

export const Route = createFileRoute("/app/connect/map")({
  head: () => ({ meta: [{ title: "Kort & zoner — Freyra" }] }),
  component: Page,
});

const SKALLEBAEK_SLUG = "skallebaek-biodiversity-pilot";
const NO_DRONE_UPLOAD_POINTS: DroneUploadMapPoint[] = [];

function Page() {
  const { user, currentOrg, currentProject, loading, refreshing } = useAuth();
  const projectsQuery = useQuery({
    queryKey: ["projects", user?.id, currentOrg?.id],
    queryFn: () => getProjects(currentOrg!.id),
    enabled: !!user?.id && !!currentOrg?.id && !loading && !refreshing,
    staleTime: 5 * 60 * 1000,
  });

  const projects = useMemo(
    () =>
      !loading && !refreshing && !projectsQuery.isError && currentOrg
        ? (projectsQuery.data ?? []).filter((project) =>
            currentOrg.projects.some((allowed) => allowed.id === project.id),
          )
        : [],
    [projectsQuery.data, projectsQuery.isError, currentOrg, loading, refreshing],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    setSelectedId(null);
  }, [user?.id, currentOrg?.id, currentProject?.id]);
  const [isExportingGeoJSON, setIsExportingGeoJSON] = useState(false);
  const [isExportingCsv, setIsExportingCsv] = useState(false);
  const [geoJSONExportError, setGeoJSONExportError] = useState<string | null>(null);
  const [boundaryEditActive, setBoundaryEditActive] = useState(false);
  const [showDroneUploads, setShowDroneUploads] = useState(true);

  const project = useMemo(() => {
    if (!projects.length) return null;
    if (selectedId) return projects.find((p) => p.id === selectedId) ?? null;
    if (currentProject) return projects.find((p) => p.id === currentProject.id) ?? null;
    return (
      projects.find((p) => p.slug === SKALLEBAEK_SLUG) ??
      projects.find((p) => p.geometry_centroid_lat && p.geometry_centroid_lng) ??
      projects[0]
    );
  }, [projects, selectedId, currentProject]);

  const droneUploadMapQuery = useQuery({
    queryKey: ["drone-upload-map-overview", project?.id],
    queryFn: () => getDroneUploadMapOverview(project!.id),
    enabled: Boolean(project?.id),
    staleTime: 30_000,
  });
  const droneUploadOverview = droneUploadMapQuery.data;
  const droneUploadPoints = droneUploadOverview?.points ?? NO_DRONE_UPLOAD_POINTS;

  const { ndvi } = useNdvi(
    project?.id ?? "",
    project?.geometry_centroid_lat ?? null,
    project?.geometry_centroid_lng ?? null,
  );

  const map = useMapEditor(project, ndvi);
  const analysis = useFullAnalysis(project);
  const savedAnalysisResults = [
    analysis.result?.ndvi,
    analysis.result?.biodiversity,
    analysis.result?.carbon,
    analysis.result?.water,
  ].filter((result) => result?.savedToDb === true).length;

  const lat = project?.geometry_centroid_lat ?? null;
  const lng = project?.geometry_centroid_lng ?? null;
  const hasGeometry = !!project && lat != null && lng != null;
  const firstDevicePosition = map.sensors?.[0]?.coordinates;
  const mapLat = hasGeometry ? lat : (firstDevicePosition?.lat ?? null);
  const mapLng = hasGeometry ? lng : (firstDevicePosition?.lng ?? null);

  const handleExportGeoJSON = async () => {
    if (!project || isExportingGeoJSON || map.isBoundaryBusy || boundaryEditActive) return;
    setIsExportingGeoJSON(true);
    setGeoJSONExportError(null);

    try {
      const geoJSON = await getProjectGeoJSON(project.id, project.name, {
        polygon: project.geometry_polygon ?? null,
        areaHa: project.geometry_area_ha,
        source: project.geometry_source,
        municipality: project.municipality,
        status: project.status,
      });
      await downloadGeoJSON(geoJSON, project.slug ?? "projekt", { projectId: project.id });
    } catch (error) {
      setGeoJSONExportError(
        error instanceof Error ? error.message : "GeoJSON-eksporten fejlede af en ukendt årsag.",
      );
    } finally {
      setIsExportingGeoJSON(false);
    }
  };

  const handleExportMetricsCsv = async () => {
    if (!project || isExportingCsv) return;
    setIsExportingCsv(true);
    setGeoJSONExportError(null);
    try {
      const csv = await buildMetricsCsv(project, analysis.summary);
      await downloadProjectCsv(csv, `${project.slug ?? "projekt"}-metrics.csv`, {
        projectId: project.id,
      });
    } catch {
      setGeoJSONExportError("CSV-udtrækket kunne ikke registreres og hentes. Prøv igen.");
    } finally {
      setIsExportingCsv(false);
    }
  };

  const handleExportZonesCsv = async () => {
    if (!project || map.zones.length === 0 || isExportingCsv) return;
    setIsExportingCsv(true);
    setGeoJSONExportError(null);
    try {
      await downloadProjectCsv(buildZonesCsv(map.zones), `${project.slug ?? "projekt"}-zoner.csv`, {
        projectId: project.id,
      });
    } catch {
      setGeoJSONExportError("CSV-udtrækket kunne ikke registreres og hentes. Prøv igen.");
    } finally {
      setIsExportingCsv(false);
    }
  };

  return (
    <main className="p-4 sm:p-6 w-full min-w-0 space-y-4">
      <PageHeader
        title="Kort & zoner"
        description="Geospatialt arbejdsrum — tegn projektgrænse og zoner, slå lag til/fra og se datadækning."
      />

      {/* Fejl- og succes-bannere */}
      {map.lastError && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-0">{map.lastError}</span>
          <button onClick={map.clearError} aria-label="Luk">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {map.boundarySaved && (
        <div className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          Projektgrænse gemt — areal og centroid er opdateret.
        </div>
      )}
      {geoJSONExportError && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-0">Dataeksport: {geoJSONExportError}</span>
          <button onClick={() => setGeoJSONExportError(null)} aria-label="Luk eksportfejl">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[260px_minmax(0,1fr)_300px] gap-4 min-w-0">
        {/* ── Left panel ───────────────────────────────────────────── */}
        <div className="space-y-4 min-w-0">
          <Card className="p-4">
            <div className="text-xs text-muted-foreground mb-1.5">Projekt</div>
            <select
              value={project?.id ?? ""}
              onChange={(e) => setSelectedId(e.target.value)}
              className="w-full rounded-lg border bg-background px-2.5 py-2 text-sm"
              disabled={!projects.length || boundaryEditActive}
            >
              {!projects.length && <option value="">Indlæser…</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {project && (
              <div className="text-[11px] text-muted-foreground mt-2 space-y-0.5">
                <div className="inline-flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  {lat != null && lng != null
                    ? `${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`
                    : "Ingen koordinater"}
                </div>
                <div>Areal: {project.geometry_area_ha?.toFixed(1) ?? "—"} ha</div>
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-3">
            <div className="text-sm font-semibold">Kortlag</div>
            <LayerToggle
              label="Registrerede enheder"
              checked={map.showSensors}
              onChange={map.setShowSensors}
            />
            <LayerToggle
              label="§3 natur"
              checked={map.showParagraph3}
              onChange={map.setShowParagraph3}
            />
            <LayerToggle
              label="Vandløb"
              checked={map.showWatercourses}
              onChange={map.setShowWatercourses}
            />
            <LayerToggle
              label="NDVI overlay"
              checked={map.showNdviOverlay}
              onChange={map.setShowNdviOverlay}
            />
            <LayerToggle
              label={`Dronefotos (${droneUploadOverview?.mappableUploads ?? 0})`}
              checked={showDroneUploads}
              onChange={setShowDroneUploads}
            />
            <div className="text-[11px] text-muted-foreground space-y-1" aria-live="polite">
              {droneUploadMapQuery.isLoading ? (
                <div>Henter dronefoto-positioner…</div>
              ) : droneUploadMapQuery.isError ? (
                <div className="space-y-1">
                  <div className="text-destructive">Dronefotos kunne ikke hentes.</div>
                  <button
                    type="button"
                    className="underline underline-offset-2"
                    onClick={() => void droneUploadMapQuery.refetch()}
                  >
                    Prøv igen
                  </button>
                </div>
              ) : droneUploadOverview?.receivedDroneUploads ? (
                <>
                  <div>
                    {droneUploadOverview.mappableUploads} GPS-punkt
                    {droneUploadOverview.mappableUploads === 1 ? "" : "er"} ·{" "}
                    {droneUploadOverview.missingCameraPosition} uden brugbar position
                  </div>
                  <div className="text-amber-700 dark:text-amber-400">
                    {droneUploadOverview.unvalidatedCameraPositions} viste browserpunkter er
                    ubekræftede og kun til orientering.
                  </div>
                </>
              ) : (
                <div>Ingen modtagne dronefotos i projektet.</div>
              )}
            </div>
          </Card>

          <SpeciesIdentifier project={project} />
        </div>

        {/* ── Center: toolbar + map ────────────────────────────────── */}
        <div className="space-y-3 min-w-0">
          <div className="rounded-xl border bg-card overflow-hidden">
            {mapLat !== null && mapLng !== null && project ? (
              <MapEditorMap
                key={project.id}
                projectId={project.id}
                projectName={project.name}
                lat={mapLat}
                lng={mapLng}
                areaHa={project.geometry_area_ha ?? undefined}
                boundaryGeoJSON={project.geometry_polygon as never}
                zones={map.zones}
                sensors={map.sensors}
                droneUploadPoints={droneUploadPoints}
                showSensors={map.showSensors}
                showDroneUploads={showDroneUploads}
                showParagraph3={map.showParagraph3}
                showWatercourses={map.showWatercourses}
                showNdviOverlay={map.showNdviOverlay}
                ndviValue={ndvi}
                drawMode={map.drawMode}
                onDrawModeChange={map.setDrawMode}
                onZoneCreated={map.handleZoneCreated}
                onZoneClicked={map.setSelectedZone}
                onBoundaryDrawn={map.handleBoundaryDrawn}
                paragraph3Areas={map.paragraph3Areas}
                watercourseFeatures={map.watercourseFeatures}
                boundaryBusy={map.isBoundaryBusy}
                onBoundaryEditStateChange={setBoundaryEditActive}
                height={540}
              />
            ) : (
              <div className="h-[540px] grid place-items-center text-sm text-muted-foreground px-6 text-center">
                {projectsQuery.isLoading
                  ? "Indlæser projekter…"
                  : "Vælg et projekt med koordinater for at se kortet."}
              </div>
            )}
          </div>
        </div>

        {/* ── Right panel ──────────────────────────────────────────── */}
        <div className="space-y-4 min-w-0">
          <Card>
            <CardHeader title="Datastatus" subtitle="Status pr. datakilde" />
            <div className="px-5 pb-5 space-y-3">
              <CoverageBar label="Enheder online" value={map.coverage.sensor} />
              <p role="status" className="text-xs text-muted-foreground">
                {map.deviceStatus}
              </p>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-muted-foreground">Satellit (NDVI)</span>
                <span>{map.coverage.satelliteAvailable ? "Værdi tilgængelig" : "Ingen værdi"}</span>
              </div>
              <CoverageBar label="§3-overlap af projektareal" value={map.coverage.nature} />
              <CoverageBar label="Feltobservationer" value={map.coverage.field} />
              {map.natureStatus && (
                <p role="status" className="text-xs text-muted-foreground">
                  {map.natureStatus}
                </p>
              )}
            </div>
          </Card>

          {ndvi != null && (
            <Card className="p-4">
              <div className="text-xs text-muted-foreground">Aktuel NDVI</div>
              <div className="text-2xl font-semibold mt-1">{ndvi.toFixed(2)}</div>
              <div className="text-[11px] text-muted-foreground mt-1">
                Sentinel-2 — opdateres automatisk
              </div>
            </Card>
          )}

          {/* ── Fuld miljøanalyse ─────────────────────────────────────── */}
          <Card>
            <CardHeader title="Miljøanalyse" subtitle="Satellit, natur, klima og vand" />
            <div className="px-5 pb-5 space-y-3">
              <button
                onClick={analysis.run}
                disabled={analysis.isRunning || !hasGeometry}
                className="w-full text-sm rounded-lg bg-primary text-primary-foreground px-3 py-2.5 font-medium disabled:opacity-50"
              >
                {analysis.isRunning ? analysis.stepLabel : "▶ Kør fuld analyse"}
              </button>

              {analysis.error && <div className="text-xs text-destructive">{analysis.error}</div>}

              {analysis.summary && (
                <div className="space-y-2 text-sm">
                  <ResultRow label="NDVI" value={analysis.summary.ndviValue?.toFixed(2) ?? "—"} />
                  <ResultRow
                    label="Biodiversitet"
                    value={
                      analysis.summary.biodiversityScore != null
                        ? `${analysis.summary.biodiversityScore}/100 · ${analysis.summary.biodiversityClass}`
                        : "—"
                    }
                  />
                  <ResultRow
                    label="§3-natur"
                    value={
                      analysis.summary.p3OverlapHa != null
                        ? `${analysis.summary.p3OverlapHa} ha`
                        : "—"
                    }
                  />
                  <ResultRow
                    label="Arter"
                    value={
                      analysis.summary.speciesCount != null
                        ? `${analysis.summary.speciesCount} (${analysis.summary.redListedCount ?? 0} rødlistede)`
                        : "—"
                    }
                  />
                  <ResultRow
                    label="CO₂-binding"
                    value={
                      analysis.summary.annualCO2 != null
                        ? `${analysis.summary.annualCO2} t/år`
                        : "—"
                    }
                  />
                  <ResultRow label="Vandrisiko" value={analysis.summary.waterRisk ?? "—"} />
                  <div className="text-[11px] text-muted-foreground pt-1">
                    Kørsel afsluttet på {analysis.durationS}s —{" "}
                    {savedAnalysisResults > 0
                      ? `${savedAnalysisResults} resultat${savedAnalysisResults === 1 ? "" : "er"} gemt i databasen`
                      : "ingen analyseresultater gemt"}
                    {analysis.stepsFailed.length > 0 &&
                      ` · ${analysis.stepsFailed.length} trin fejlede`}
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* ── Dataudtræk ────────────────────────────────────────────── */}
          <Card>
            <CardHeader title="Dataudtræk" subtitle="Download projektets data" />
            <div className="px-5 pb-5 space-y-2">
              <button
                onClick={() => void handleExportGeoJSON()}
                disabled={
                  !project || isExportingGeoJSON || map.isBoundaryBusy || boundaryEditActive
                }
                className="w-full text-sm rounded-lg border px-3 py-2 hover:bg-muted text-left disabled:opacity-50"
              >
                {isExportingGeoJSON
                  ? "Henter verificeret GeoJSON…"
                  : "⬇ GeoJSON — verificeret projektdata"}
              </button>
              <button
                onClick={handleExportMetricsCsv}
                disabled={!project || isExportingCsv}
                className="w-full text-sm rounded-lg border px-3 py-2 hover:bg-muted text-left disabled:opacity-50"
              >
                ⬇ CSV — indikatorer og analyseresultater
              </button>
              <button
                onClick={handleExportZonesCsv}
                disabled={!project || map.zones.length === 0 || isExportingCsv}
                className="w-full text-sm rounded-lg border px-3 py-2 hover:bg-muted text-left disabled:opacity-50"
              >
                ⬇ CSV — zoner med areal
              </button>
            </div>
          </Card>
        </div>
      </div>

      {/* ── Zone list ──────────────────────────────────────────────── */}
      <Card>
        <CardHeader
          title="Zoner"
          subtitle={`${map.zones.length} zone${map.zones.length === 1 ? "" : "r"} registreret`}
        />
        <div className="px-5 pb-5">
          {map.zones.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              Ingen zoner endnu. Brug "Tegn zone" til at oprette den første.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {map.zones.map((zone) => (
                <button
                  key={zone.id}
                  onClick={() => map.setSelectedZone(zone)}
                  className="rounded-xl border p-3 text-left hover:bg-muted transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium truncate">{zone.name}</div>
                    <Pill tone="default">{ZONE_TYPE_LABELS[zone.area_type]}</Pill>
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    {zone.area_ha?.toFixed(2) ?? "—"} ha
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* ── New zone dialog ────────────────────────────────────────── */}
      <NewZoneDialog
        open={!!map.newZoneState}
        areaHa={map.newZoneState?.area_ha ?? 0}
        defaultName={map.newZoneState?.name ?? ""}
        isSaving={map.isSavingZone}
        onCancel={map.cancelNewZone}
        onConfirm={(name, type) => map.confirmCreateZone(name, type)}
      />

      {/* ── Zone detail dialog (rediger/slet) ──────────────────────── */}
      <ZoneDetailDialog
        zone={map.selectedZone}
        isUpdating={map.isUpdatingZone}
        isDeleting={map.isDeletingZone}
        onClose={() => map.setSelectedZone(null)}
        onSave={(id, name, type) => map.updateZone(id, { name, area_type: type })}
        onDelete={(id) => map.deleteZone(id)}
      />
    </main>
  );
}

// ─── UI bits ─────────────────────────────────────────────────────────────────

function LayerToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between text-sm cursor-pointer">
      <span>{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function ResultRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="font-medium text-right">{value}</span>
    </div>
  );
}

function CoverageBar({ label, value }: { label: string; value: number | null }) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span>Ikke beregnet</span>
      </div>
    );
  }
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  const tone = pct >= 75 ? "bg-success" : pct >= 40 ? "bg-warning" : "bg-destructive";
  return (
    <div>
      <div className="flex items-center justify-between text-xs mb-1">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{pct}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function NewZoneDialog({
  open,
  areaHa,
  defaultName,
  isSaving,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  areaHa: number;
  defaultName: string;
  isSaving: boolean;
  onCancel: () => void;
  onConfirm: (name: string, type: ZoneType) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [type, setType] = useState<ZoneType>("nature");

  // sync default name when dialog opens
  useEffect(() => {
    if (open) {
      setName(defaultName);
      setType("nature");
    }
  }, [open, defaultName]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ny zone</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="text-muted-foreground">
            Beregnet areal:{" "}
            <span className="text-foreground font-medium">{areaHa.toFixed(2)} ha</span>
          </div>
          <label className="block">
            <div className="text-xs text-muted-foreground mb-1">Navn</div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border bg-background px-2.5 py-2 text-sm"
              placeholder="Zone navn"
            />
          </label>
          <label className="block">
            <div className="text-xs text-muted-foreground mb-1">Type</div>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ZoneType)}
              className="w-full rounded-lg border bg-background px-2.5 py-2 text-sm"
            >
              {Object.entries(ZONE_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <DialogFooter>
          <button onClick={onCancel} className="text-sm rounded-lg border px-3 py-2 hover:bg-muted">
            Annullér
          </button>
          <button
            disabled={isSaving || !name.trim()}
            onClick={() => onConfirm(name.trim(), type)}
            className="text-sm rounded-lg bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50"
          >
            {isSaving ? "Gemmer…" : "Gem zone"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ZoneDetailDialog({
  zone,
  isUpdating,
  isDeleting,
  onClose,
  onSave,
  onDelete,
}: {
  zone: Zone | null;
  isUpdating: boolean;
  isDeleting: boolean;
  onClose: () => void;
  onSave: (id: string, name: string, type: ZoneType) => void;
  onDelete: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<ZoneType>("nature");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (zone) {
      setName(zone.name);
      setType(zone.area_type);
      setConfirmDelete(false);
    }
  }, [zone]);

  if (!zone) return null;

  return (
    <Dialog open={!!zone} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Redigér zone</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="text-muted-foreground">
            Areal:{" "}
            <span className="text-foreground font-medium">
              {zone.area_ha?.toFixed(2) ?? "—"} ha
            </span>
            <span className="mx-2">·</span>
            Oprettet: {new Date(zone.created_at).toLocaleDateString("da-DK")}
          </div>
          <label className="block">
            <div className="text-xs text-muted-foreground mb-1">Navn</div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border bg-background px-2.5 py-2 text-sm"
            />
          </label>
          <label className="block">
            <div className="text-xs text-muted-foreground mb-1">Type</div>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ZoneType)}
              className="w-full rounded-lg border bg-background px-2.5 py-2 text-sm"
            >
              {Object.entries(ZONE_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {confirmDelete ? (
            <div className="flex items-center gap-2 mr-auto">
              <span className="text-xs text-destructive">Slet permanent?</span>
              <button
                disabled={isDeleting}
                onClick={() => onDelete(zone.id)}
                className="text-sm rounded-lg bg-destructive text-destructive-foreground px-3 py-2 disabled:opacity-50"
              >
                {isDeleting ? "Sletter…" : "Ja, slet"}
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="text-sm rounded-lg border px-3 py-2 hover:bg-muted"
              >
                Nej
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="text-sm rounded-lg border border-destructive/40 text-destructive px-3 py-2 hover:bg-destructive/10 mr-auto"
            >
              Slet zone
            </button>
          )}
          <button onClick={onClose} className="text-sm rounded-lg border px-3 py-2 hover:bg-muted">
            Annullér
          </button>
          <button
            disabled={isUpdating || !name.trim()}
            onClick={() => onSave(zone.id, name.trim(), type)}
            className="text-sm rounded-lg bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50"
          >
            {isUpdating ? "Gemmer…" : "Gem ændringer"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
