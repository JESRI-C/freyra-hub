import { ReachMap } from "@/components/maps/ReachMap";
import { useAuth } from "@/lib/auth";
import { createFileRoute, notFound, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useQuery } from "@tanstack/react-query";
import { useState, useMemo, type ReactNode } from "react";
import { ArrowLeft, Images, MapPin, ShieldAlert } from "lucide-react";
import { getProjectBySlug } from "@/services/projects-service";
import { resolveProjectGeometry } from "@/services/geo-service";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { useProjectMapDevices } from "@/hooks/useProjectMapDevices";
import { withMapDevices } from "@/services/map-export-service";
import { buildProjectEnvironmentalContext } from "@/services/connector-service";
import {
  getMapLayers,
  getProjectGeoJSON,
  getProjectMetrics,
  type MapLayer,
} from "@/services/geospatial-service";
import { fetchAndIngestNatureGeo, type NatureGeoResult } from "@/lib/nature-geo.functions";
import { PublicNatureCandidatesStatus } from "@/components/maps/PublicNatureCandidatesStatus";
import { getDroneUploadMapOverview } from "@/services/monitoring/drone-upload-map-service";
import { LiveProjectMap } from "@/components/maps/LiveProjectMap";
import { LayerControlPanel } from "@/components/maps/LayerControlPanel";
import { ProjectMetricsPanel } from "@/components/maps/ProjectMetricsPanel";
import { ConnectorStatusPanel } from "@/components/maps/ConnectorStatusPanel";
import { MapExportPanel } from "@/components/maps/MapExportPanel";
import { FieldSensorPanel } from "@/components/project-workspace/FieldSensorPanel";
import { NdviCard } from "@/components/project/NdviCard";
import { EnvironmentalCard } from "@/components/project/EnvironmentalCard";
import { BiodiversityCard } from "@/components/project/BiodiversityCard";
import { projectMapConnectorStatus } from "@/services/map-connector-status";

export const Route = createFileRoute("/app/projects/map/$slug")({
  head: () => ({ meta: [{ title: "Geodata-kort — Freyra" }] }),
  // The project and map queries need the browser-persisted Supabase session.
  // Server rendering would run them without the user's JWT and can false-404.
  ssr: false,
  loader: async ({ context: { queryClient }, params: { slug } }) => {
    const project = await queryClient.ensureQueryData({
      queryKey: ["project-by-slug", slug],
      queryFn: () => getProjectBySlug(slug),
    });
    if (!project) throw notFound();
    return project;
  },
  component: GeoMapPage,
  notFoundComponent: () => (
    <div className="p-6 text-center text-muted-foreground">Projekt ikke fundet.</div>
  ),
});

// ─── Page ─────────────────────────────────────────────────────────────────────

function CurrentNature({
  projectId,
  polygon,
  accessVerified,
  children,
}: {
  projectId: string;
  polygon: unknown;
  accessVerified: boolean;
  children: (result?: NatureGeoResult) => ReactNode;
}) {
  const { user, orgId } = useAuth();
  const query = useQuery({
    queryKey: ["nature-geo", projectId, polygon, user?.id, orgId],
    queryFn: () => fetchAndIngestNatureGeo({ data: { projectId } }),
    enabled: accessVerified,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
  });
  const result =
    accessVerified &&
    query.isSuccess &&
    query.isFetchedAfterMount &&
    !query.isPlaceholderData &&
    query.fetchStatus === "idle"
      ? query.data
      : undefined;
  const drawable =
    result?.mode === "live" && result.status === "partial" && result.provenance && !result.error;
  return (
    <>
      {children(drawable ? result : undefined)}
      {accessVerified && (
        <PublicNatureCandidatesStatus
          result={result}
          loading={query.isPending || query.isFetching}
          requestFailed={query.isError || !!result?.error}
        />
      )}
    </>
  );
}

function GeoMapPage() {
  const { slug } = Route.useParams();
  const { user, orgId } = useAuth();

  const {
    data: project,
    isError: projectFailed,
    fetchStatus: projectFetch,
  } = useSuspenseQuery({
    queryKey: ["project-by-slug", slug],
    queryFn: () => getProjectBySlug(slug),
  });

  const projectId = project?.id ?? "";
  // DB-tegnet polygon vinder over seed-geometri; seed er kun fallback.
  const geometry = useMemo(
    () =>
      resolveProjectGeometry(project, {
        allowSeedFallback: !isSupabaseConfigured,
      }),
    [project],
  );
  const mapDevices = useProjectMapDevices(projectId);

  // Environmental context for DMI overlay
  const environmentalQuery = useQuery({
    queryKey: ["map-environmental-context", projectId, geometry],
    queryFn: () =>
      buildProjectEnvironmentalContext(
        projectId,
        project?.name ?? "",
        project?.location_name ?? "Danmark",
        project?.municipality ?? "Danmark",
        geometry,
      ),
    enabled: !!projectId,
  });
  const envCtx =
    !environmentalQuery.isError &&
    !environmentalQuery.isFetching &&
    environmentalQuery.data?.projectId === projectId
      ? environmentalQuery.data
      : undefined;
  const connectorStatuses = projectMapConnectorStatus({
    projectId,
    context: environmentalQuery.data,
    fetching: environmentalQuery.isPending || environmentalQuery.isFetching,
    failed: environmentalQuery.isError,
  });

  // Geo data
  const { data: mapLayers = [] } = useQuery({
    queryKey: ["map-layers"],
    queryFn: getMapLayers,
  });
  const deviceAwareLayers = mapLayers.map<MapLayer>((layer) =>
    layer.slug === "sensors"
      ? {
          ...layer,
          name: "Registrerede enheder",
          provider: "Projektets gemte data",
          status: mapDevices.devices ? "stored" : "unavailable",
        }
      : layer,
  );

  const geoJSONQuery = useQuery({
    queryKey: ["project-geojson", projectId, project?.geometry_polygon],
    queryFn: () =>
      getProjectGeoJSON(projectId, project?.name ?? "Projekt", {
        polygon: project?.geometry_polygon ?? null,
        areaHa: project?.geometry_area_ha,
        source: project?.geometry_source,
        municipality: project?.municipality,
        status: project?.status,
      }),
    enabled: !!projectId,
  });
  const geoJSON = geoJSONQuery.data ?? null;

  const metricsQuery = useQuery({
    queryKey: ["project-metrics", projectId],
    queryFn: () => getProjectMetrics(projectId),
    enabled: !!projectId,
  });
  const metrics = metricsQuery.data;

  const droneUploadsQuery = useQuery({
    queryKey: ["drone-upload-map-overview", projectId],
    queryFn: () => getDroneUploadMapOverview(projectId),
    enabled: !!projectId,
  });
  const droneUploadOverview = droneUploadsQuery.data;

  // Layer visibility state
  // The catalogue can already be cached on reopening. Its availability flags
  // are not user selections. Use the same defaults on both entry paths.
  const [visibleSlugs, setVisibleSlugs] = useState(() => new Set(["project_area", "sensors"]));

  const toggleLayer = (slug: string) => {
    setVisibleSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) {
        next.delete(slug);
      } else {
        next.add(slug);
      }
      return next;
    });
  };
  const exportPreparation = useMemo(() => {
    if (geoJSONQuery.isError)
      return { data: null, reason: "Kortdata kunne ikke hentes. Eksport er deaktiveret." };
    if (!geoJSON) return { data: null, reason: "Henter kortdata til eksport…" };
    if (visibleSlugs.has("sensors") && mapDevices.devices === null)
      return { data: null, reason: mapDevices.status };
    try {
      return {
        data: withMapDevices(
          geoJSON,
          visibleSlugs.has("sensors") ? (mapDevices.devices ?? []) : [],
        ),
        reason: null,
      };
    } catch {
      return {
        data: null,
        reason: "Kortets enhedsdata kunne ikke afstemmes med sagen. Hent data igen.",
      };
    }
  }, [geoJSON, geoJSONQuery.isError, visibleSlugs, mapDevices.devices, mapDevices.status]);

  if (!project) return null;

  return (
    <main className="p-6 max-w-[1400px] w-full mx-auto space-y-5 pb-16">
      {/* Header */}
      <div className="flex items-start gap-4">
        <Link
          to="/app/projects/$slug"
          params={{ slug }}
          className="h-9 w-9 rounded-xl border bg-card flex items-center justify-center text-muted-foreground hover:text-foreground transition shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <MapPin className="h-3 w-3" />
            <span>Geodata-kort</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight truncate">{project.name}</h1>
          {project.municipality && (
            <p className="text-sm text-muted-foreground mt-0.5">
              {project.municipality}
              {project.location_name ? ` · ${project.location_name}` : ""}
            </p>
          )}
        </div>
        <Link
          to="/app/projects/$slug"
          params={{ slug }}
          className="hidden sm:inline-flex items-center gap-1.5 text-sm text-primary hover:underline shrink-0"
        >
          Projektworkspace →
        </Link>
      </div>

      {/* Main layout: map + side panel */}
      <div className="grid lg:grid-cols-[1fr_320px] gap-5 items-start">
        {/* Left: Map */}
        <div className="space-y-4">
          {projectFailed && (
            <p role="alert">Sagen kunne ikke bekræftes. Natur- og vandløbslag er skjult.</p>
          )}
          <ReachMap projectId={projectId} organizationId={project.organization_id} slug={slug}>
            {(reach, accessVerified) => (
              <CurrentNature
                key={JSON.stringify([user?.id, orgId, projectId])}
                projectId={projectId}
                polygon={project.geometry_polygon}
                accessVerified={accessVerified && !projectFailed && projectFetch === "idle"}
              >
                {(natureGeo) => (
                  <div className="rounded-2xl overflow-hidden border shadow-sm">
                    <LiveProjectMap
                      reach={reach}
                      geometry={geometry}
                      projectName={project.name}
                      projectId={projectId}
                      height={540}
                      droneUploadPoints={droneUploadOverview?.points ?? []}
                      sensors={mapDevices.points}
                      showDeviceLayer={visibleSlugs.has("sensors")}
                      paragraph3GeoJSON={
                        visibleSlugs.has("protected_nature")
                          ? (natureGeo?.paragraph3 ?? null)
                          : null
                      }
                      watercoursesGeoJSON={
                        visibleSlugs.has("watercourses") ? (natureGeo?.watercourses ?? null) : null
                      }
                      dmiData={
                        envCtx?.liveData?.weather
                          ? {
                              temperature: envCtx.liveData.weather.temperature,
                              windSpeed: envCtx.liveData.weather.windSpeed,
                              precipitation: envCtx.liveData.weather.precipitation,
                              observedAt: envCtx.liveData.weather.fetchedAt,
                              mode: envCtx.liveData.weather.mode,
                            }
                          : undefined
                      }
                    />
                  </div>
                )}
              </CurrentNature>
            )}
          </ReachMap>

          {droneUploadsQuery.isError && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              Dronefoto-positioner kunne ikke indlæses: {droneUploadsQuery.error.message}
            </div>
          )}

          {droneUploadOverview && droneUploadOverview.receivedDroneUploads > 0 && (
            <div className="flex flex-col gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-950 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2">
                <Images className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-medium">
                    {droneUploadOverview.mappableUploads} af{" "}
                    {droneUploadOverview.receivedDroneUploads} modtagne dronefotos har en
                    GPS-kandidat på kortet
                  </div>
                  <div className="mt-0.5 flex items-start gap-1 text-xs text-violet-800">
                    <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
                    Positionerne er browseraflæste og behandles som ubekræftede i kortlaget. De
                    bruges ikke som footprint, artsbevis eller rapportgrundlag endnu.
                  </div>
                </div>
              </div>
              <Link
                to="/app/connect/upload"
                search={{ project: projectId } as never}
                className="shrink-0 text-xs font-semibold text-violet-800 hover:underline"
              >
                Se uploadkø →
              </Link>
            </div>
          )}

          {/* Metrics */}
          {metrics && <ProjectMetricsPanel metrics={metrics} />}
          {metricsQuery.isError && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              Projektmålinger kunne ikke indlæses: {metricsQuery.error.message}
            </div>
          )}

          <NdviCard
            projectId={projectId}
            lat={geometry.centroid?.lat ?? null}
            lng={geometry.centroid?.lng ?? null}
          />
          <BiodiversityCard project={project} />
          <EnvironmentalCard project={project} />

          {/* Sensor panel */}
          {visibleSlugs.has("sensors") && (
            <FieldSensorPanel
              sensors={mapDevices.devices}
              status={mapDevices.status}
              refreshing={mapDevices.refreshing}
              onRefresh={mapDevices.refresh}
            />
          )}
        </div>

        {/* Right: Panels */}
        <div className="space-y-4">
          <LayerControlPanel
            layers={
              deviceAwareLayers.length > 0
                ? deviceAwareLayers
                : [
                    {
                      id: "l1",
                      name: "Projektområde",
                      slug: "project_area",
                      category: "nature",
                      provider: null,
                      layerType: "geojson",
                      isActive: true,
                      requiresApiKey: false,
                      refreshInterval: null,
                      status: "preview",
                    },
                    {
                      id: "l2",
                      name: "Beskyttet natur (§3)",
                      slug: "protected_nature",
                      category: "nature",
                      provider: "Miljøportal",
                      layerType: "wfs",
                      isActive: true,
                      requiresApiKey: false,
                      refreshInterval: "24h",
                      status: "preview",
                    },
                    {
                      id: "l3",
                      name: "Vandløb",
                      slug: "watercourses",
                      category: "water",
                      provider: "Miljøportal",
                      layerType: "wfs",
                      isActive: true,
                      requiresApiKey: false,
                      refreshInterval: "24h",
                      status: "preview",
                    },
                    {
                      id: "l4",
                      name: "Jordbundstyper",
                      slug: "soil_types",
                      category: "terrain",
                      provider: "GEUS",
                      layerType: "wms",
                      isActive: true,
                      requiresApiKey: false,
                      refreshInterval: "7d",
                      status: "preview",
                    },
                    {
                      id: "l5",
                      name: "Sentinel-2 NDVI",
                      slug: "sentinel_ndvi",
                      category: "satellite",
                      provider: "Copernicus",
                      layerType: "tile",
                      isActive: false,
                      requiresApiKey: true,
                      refreshInterval: "5d",
                      status: "preview",
                    },
                    {
                      id: "l6",
                      name: "Registrerede enheder",
                      slug: "sensors",
                      category: "sensors",
                      provider: "Projektets gemte data",
                      layerType: "sensor",
                      isActive: true,
                      requiresApiKey: false,
                      refreshInterval: "30s",
                      status: mapDevices.devices ? "stored" : "unavailable",
                    },
                  ]
            }
            visibleSlugs={visibleSlugs}
            onToggle={toggleLayer}
          />

          <ConnectorStatusPanel
            connectors={[
              ...connectorStatuses,
              {
                name: "Registrerede enheder",
                slug: "iot",
                provider: "Projektets gemte data",
                status: mapDevices.devices
                  ? "stored"
                  : mapDevices.refreshing
                    ? "preview"
                    : "unavailable",
                note: mapDevices.status,
              },
            ]}
          />

          {geoJSONQuery.isError && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              Eksport er deaktiveret: {geoJSONQuery.error.message}
            </div>
          )}

          <MapExportPanel
            geoJSON={exportPreparation.data}
            projectId={projectId}
            projectName={project.name}
            disabledReason={exportPreparation.reason}
          />
        </div>
      </div>
    </main>
  );
}
