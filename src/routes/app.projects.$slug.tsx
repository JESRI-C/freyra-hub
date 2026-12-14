import {
  isWorkOrderListView,
  isWorkOrderView,
  type WorkOrderListView,
} from "@/lib/work-order-navigation";
import { createFileRoute, notFound, Link } from "@tanstack/react-router";
import { useSuspenseQuery, useQueryClient, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getSurveyRoundAccess } from "@/lib/survey-round.functions";
import { getFieldJobAccess } from "@/lib/field-job-access.functions";
import {
  ProjectWorkOrdersWorkspace,
  type WorkOrderView,
} from "@/components/project/ProjectWorkOrdersWorkspace";
import { useState, useEffect, useMemo } from "react";
import { toast } from "sonner";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { isDemoDataEnabled } from "@/lib/data-mode";
import {
  ShieldCheck,
  RefreshCw,
  Eye,
  FileText,
  AlertTriangle,
  Activity,
  MapPin,
  Images,
  CheckCircle2,
} from "lucide-react";
import { Card, CardHeader, Pill } from "@/components/ui-bits";
import { ProjectHeader, EditProjectDialog } from "@/components/project/ProjectHeader";
import { ProjectJourneyOverview } from "@/components/project/ProjectJourneyOverview";
import { projectJourneySearch } from "@/lib/project-journey";
import { ProjectTabs } from "@/components/project/ProjectTabs";
import { ProjectWorkspaceShell } from "@/components/project/ProjectWorkspaceShell";
import {
  PROJECT_TABS,
  projectViewSearch,
  resolveProjectView,
  type ProjectTab,
} from "@/lib/project-navigation";
import { WorkflowReportPanel } from "@/components/reports/WorkflowReportPanel";
import { WorkflowFollowupPanel } from "@/components/project/WorkflowFollowupPanel";
import {
  MunicipalCaseWorkspace,
  MUNICIPAL_STEPS,
  type MunicipalStep,
} from "@/components/project/MunicipalCaseWorkspace";
import { DroneSurveyWorkspace } from "@/components/project/DroneSurveyWorkspace";
import { PublicBaselinePanel } from "@/components/project/PublicBaselinePanel";
import { IndicatorCard } from "@/components/project/IndicatorCard";
import { IndicatorDetail } from "@/components/indicators/IndicatorDetail";
import { SitesPanel } from "@/components/project/SitesPanel";
import { DataSourcesPanel } from "@/components/project/DataSourcesPanel";
import { ActionItem } from "@/components/project/ActionItem";
import { EvidenceList } from "@/components/project/EvidenceList";
import { EvidenceUploadForm } from "@/components/project/EvidenceUploadForm";
import { DocumentList } from "@/components/documents/DocumentList";
import { GenerateReportDialog } from "@/components/documents/GenerateReportDialog";
import { DocumentationScore } from "@/components/documents/DocumentationScore";
import { computeDocumentationScore, listDocuments } from "@/services/documents-service";
import { ReportPreviewCard } from "@/components/project/ReportPreviewCard";
import { ProjectReportRecords } from "@/components/reports/ProjectReportRecords";
import { MunicipalReportPanel } from "@/components/reports/MunicipalReportPanel";
import { DroneImageInspectionPanel } from "@/components/project/DroneImageInspectionPanel";
import { NdviCard } from "@/components/project/NdviCard";
import { EnvironmentalCard } from "@/components/project/EnvironmentalCard";
import { BiodiversityCard } from "@/components/project/BiodiversityCard";
import {
  getProjectBySlug,
  getSitesByProject,
  getDataSourcesByProject,
} from "@/services/projects-service";
import { getIndicatorsByProject } from "@/services/indicators-service";
import { getReportsByProject } from "@/services/reports-service";
import { getAuditEventsByProject, auditEventIcon } from "@/services/audit-service";
import { AuditTrailPanel } from "@/components/audit/AuditTrailPanel";
import { ProjectMembersPanel } from "@/components/project/ProjectMembersPanel";
import { getMyProjectRole, permissionsFor } from "@/services/project-members-service";
import { useAuth } from "@/lib/auth";
import {
  getOpenActionsByProject,
  actionPriorityTone,
  suggestSensorActions,
  completeAction,
  startAction,
  updateActionDetails,
  createAction,
} from "@/services/actions-service";
import { getEvidenceFilesByProject } from "@/services/evidence-service";
import { getObservationsByProject, observationTypeLabel } from "@/services/observations-service";
import { generateProjectReportPreview, getRecommendedNextAction } from "@/lib/report-engine";
import { listProjectMedia } from "@/services/project-media-service";
import { getDroneUploadMapOverview } from "@/services/monitoring/drone-upload-map-service";
import { ProjectMediaGallery } from "@/components/project-workspace/ProjectMediaGallery";
import { ProjectMediaAvailabilityNotice } from "@/components/project-workspace/ProjectMediaAvailabilityNotice";
import type { AtlasViewState } from "@/lib/atlas-navigation";
import { ProjectPhotoAtlas } from "@/components/project-workspace/ProjectPhotoAtlas";
import { ProjectSourcePhoto } from "@/components/project-workspace/ProjectSourcePhoto";
import { ProjectMediaUploadPanel } from "@/components/project-workspace/ProjectMediaUploadPanel";
import { FieldSensorPanel } from "@/components/project-workspace/FieldSensorPanel";
import { LiveProjectMap } from "@/components/maps/LiveProjectMap";
import { ReachJourney } from "@/components/maps/ReachJourney";
import { useProjectMapDevices } from "@/hooks/useProjectMapDevices";
import { ProjectGeometryMap } from "@/components/data-foundation/ProjectGeometryMap";
import {
  dataSourceStatusTone,
  dataSourceStatusLabel,
  formatLastSync,
} from "@/services/data-sources-service";
import { buildProjectEnvironmentalContext } from "@/services/connector-service";
import { resolveProjectGeometry, validateProjectPolygon } from "@/services/geo-service";
import { ProjectEnvironmentalDashboard } from "@/components/data-foundation/ProjectEnvironmentalDashboard";
import type { Action } from "@/lib/supabase/types";
// ─── Icon helper ──────────────────────────────────────────────────────────────
function AuditIcon({ name }: { name: string }) {
  switch (name) {
    case "ShieldCheck":
      return <ShieldCheck className="h-4 w-4" />;
    case "RefreshCw":
      return <RefreshCw className="h-4 w-4" />;
    case "Eye":
      return <Eye className="h-4 w-4" />;
    case "FileText":
      return <FileText className="h-4 w-4" />;
    case "AlertTriangle":
      return <AlertTriangle className="h-4 w-4" />;
    default:
      return <Activity className="h-4 w-4" />;
  }
}
export const Route = createFileRoute("/app/projects/$slug")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    tab?: string;
    round?: string;
    step?: MunicipalStep;
    task?: string;
    work?: WorkOrderView;
    taskList?: WorkOrderListView;
    reviewOnly?: true;
    submissionVersion?: number;
    indicator?: string;
    media?: string;
  } => ({
    ...(typeof search.step === "string" && MUNICIPAL_STEPS.some((item) => item.id === search.step)
      ? { step: search.step as MunicipalStep }
      : {}),
    ...(typeof search.tab === "string" && TABS.some((tab) => tab.id === search.tab)
      ? { tab: search.tab }
      : {}),
    ...(typeof search.round === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.round)
      ? { round: search.round.toLowerCase() }
      : {}),
    ...(typeof search.task === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.task)
      ? { task: search.task.toLowerCase() }
      : {}),
    ...(isWorkOrderView(search.work) ? { work: search.work as WorkOrderView } : {}),
    ...(typeof search.media === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.media)
      ? { media: search.media.toLowerCase() }
      : {}),
    ...(isWorkOrderListView(search.taskList) ? { taskList: search.taskList } : {}),
    ...(search.reviewOnly === true ? { reviewOnly: true as const } : {}),
    ...(typeof search.indicator === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.indicator)
      ? { indicator: search.indicator.toLowerCase() }
      : {}),
    ...(typeof search.submissionVersion === "number" &&
    Number.isInteger(search.submissionVersion) &&
    search.submissionVersion > 0 &&
    search.submissionVersion <= 2147483647
      ? { submissionVersion: search.submissionVersion }
      : {}),
  }),
  head: () => ({ meta: [{ title: "Projekt — Freyra" }] }),
  // Project reads depend on the browser-persisted Supabase session. Rendering
  // this route on the server would execute all suspense queries without the
  // user's JWT and can turn a valid deep-link into a false RLS 404.
  ssr: false,
  loader: async ({ context: { queryClient }, params: { slug } }) => {
    const project = await queryClient.ensureQueryData({
      queryKey: ["project-by-slug", slug],
      queryFn: () => getProjectBySlug(slug),
    });
    if (!project) throw notFound();
    return project;
  },
  component: ProjectPage,
  notFoundComponent: () => (
    <div className="space-y-3 p-6 text-center text-muted-foreground">
      <p>Sagen kunne ikke findes med din aktuelle adgang.</p>
      <Link to="/app/projects" className="text-primary underline">
        Gå til Sager, og vælg en sag, du har adgang til.
      </Link>
    </div>
  ),
});
const TABS = PROJECT_TABS.map((tab) => ({ ...tab }));
// ─── Page ─────────────────────────────────────────────────────────────────────
function ProjectPage() {
  const { user, currentOrg } = useAuth();
  const project = Route.useLoaderData();
  const context = [user?.id, currentOrg?.id, project?.organization_id, project?.id];
  return <ScopedProjectPage key={JSON.stringify(context)} />;
}

function ScopedProjectPage() {
  const [atlasView, setAtlasView] = useState<AtlasViewState>();
  const { user } = useAuth();
  const { slug } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const view = resolveProjectView(search);
  const project = Route.useLoaderData();
  if (search.media && view.kind === "tab" && view.id === "medier") {
    return (
      <ProjectSourcePhoto
        projectId={project.id}
        mediaId={search.media}
        actorId={user?.id}
        onClose={() =>
          void navigate({
            search: { ...search, tab: "medier", media: undefined },
            replace: true,
          })
        }
      />
    );
  }
  return (
    <ProjectWorkspaceShell
      key={`${user?.id ?? "anonymous"}:${slug}`}
      view={view}
      taskFocused={view.kind === "tab" && view.id === "handlinger" && !!search.task}
      onNavigate={(next) => void navigate({ search: projectViewSearch(search, next) })}
      renderTab={(tab) => (
        <ProjectDetailPage activeTab={tab} atlasView={atlasView} rememberAtlas={setAtlasView} />
      )}
      renderStep={(step) => <MunicipalProjectPage step={step} />}
    />
  );
}
function MunicipalProjectPage({ step }: { step: MunicipalStep }) {
  const initialProject = Route.useLoaderData();
  const { slug } = Route.useParams();
  const cache = useQueryClient();
  const { data: project, isError } = useQuery({
    queryKey: ["project-by-slug", slug],
    queryFn: () => getProjectBySlug(slug),
    initialData: initialProject,
  });
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  if (isError || !project)
    return <p className="p-6">Sagen kunne ikke åbnes. Kontrollér din adgang, og prøv igen.</p>;
  return (
    <MunicipalCaseWorkspace
      embedded
      project={project}
      step={step}
      selectedRoundId={search.round}
      selectedActionId={search.task}
      initialWorkOrderView={search.work}
      initialTaskList={search.taskList}
      reviewOnly={!!search.reviewOnly}
      onReviewOnly={(value) =>
        void navigate({ search: { ...search, reviewOnly: value || undefined }, replace: true })
      }
      submissionVersion={search.submissionVersion}
      onTaskList={(taskList) => void navigate({ search: { ...search, taskList }, replace: true })}
      onSelectAction={(task, view) =>
        void navigate({
          search: {
            ...search,
            task,
            work: view ?? search.work,
            submissionVersion: task === search.task ? search.submissionVersion : undefined,
          },
          replace: true,
        })
      }
      onStep={(next) =>
        void navigate({ search: projectViewSearch(search, { kind: "step", id: next }) })
      }
      onRound={(round) => {
        void cache.invalidateQueries({ queryKey: ["project-by-slug", slug] });
        void cache.invalidateQueries({ queryKey: ["public-baselines", project.id] });
        void navigate({ search: { ...search, step, round } });
      }}
    />
  );
}
function ProjectDetailPage({
  activeTab,
  atlasView,
  rememberAtlas,
}: {
  activeTab: ProjectTab;
  atlasView?: AtlasViewState;
  rememberAtlas: (view: AtlasViewState) => void;
}) {
  const [editingPurpose, setEditingPurpose] = useState(false);
  const { slug } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: project } = useSuspenseQuery({
    queryKey: ["project-by-slug", slug],
    queryFn: () => getProjectBySlug(slug),
  });
  const { user: accessUser, currentOrg } = useAuth();
  const loadAccess = useServerFn(getSurveyRoundAccess);
  const actualAccess = useQuery({
    queryKey: ["municipal-case-access", accessUser?.id, project?.id],
    queryFn: () => loadAccess({ data: { projectId: project!.id } }),
    enabled: !!project && !!accessUser,
    retry: false,
  });
  const canEdit =
    actualAccess.data?.userId === accessUser?.id &&
    !!actualAccess.data?.canPersist &&
    !actualAccess.isError &&
    !actualAccess.isFetching;
  const loadFieldAccess = useServerFn(getFieldJobAccess);
  const fieldAccess = useQuery({
    queryKey: ["field-photo-upload-access", accessUser?.id, project?.id],
    queryFn: () => loadFieldAccess({ data: { projectId: project!.id } }),
    enabled: !!project && !!accessUser && activeTab === "medier",
    retry: false,
  });
  // Keep an existing form mounted while a focus-triggered permission check runs.
  // The upload action is disabled until that check settles; confirmed revocation removes it.
  const hasPhotoEditorAccess =
    actualAccess.data?.userId === accessUser?.id &&
    !!actualAccess.data?.canPersist &&
    !actualAccess.isError;
  const canUploadFieldPhoto =
    hasPhotoEditorAccess ||
    (fieldAccess.data?.userId === accessUser?.id &&
      fieldAccess.data?.projectId === project?.id &&
      !!fieldAccess.data?.canContribute &&
      !fieldAccess.isError);
  // projectId is always set when project exists; hooks below use it unconditionally
  const projectId = project?.id ?? "";
  const mapDevices = useProjectMapDevices(projectId);
  // Sub-queries — all parallel via standard suspense
  const { data: indicators } = useSuspenseQuery({
    queryKey: ["indicators", projectId],
    queryFn: () => getIndicatorsByProject(projectId),
  });
  const { data: reports } = useSuspenseQuery({
    queryKey: ["reports", projectId],
    queryFn: () => getReportsByProject(projectId),
  });
  const { data: auditEvents } = useSuspenseQuery({
    queryKey: ["audit", projectId],
    queryFn: () => getAuditEventsByProject(projectId),
  });
  const { data: actions } = useSuspenseQuery({
    queryKey: ["actions", projectId],
    queryFn: () => getOpenActionsByProject(projectId),
  });
  const { data: evidenceFiles } = useSuspenseQuery({
    queryKey: ["evidence", projectId],
    queryFn: () => getEvidenceFilesByProject(projectId),
  });
  const { data: observations } = useSuspenseQuery({
    queryKey: ["observations", projectId],
    queryFn: () => getObservationsByProject(projectId, 10),
  });
  // Optional external sources must not delay opening tasks or a saved report.
  const environmentalQuery = useQuery({
    queryKey: [
      "environmental-context",
      accessUser?.id,
      project?.organization_id,
      projectId,
      project?.geometry_polygon,
      project?.geometry_centroid_lat,
      project?.geometry_centroid_lng,
      project?.municipality,
      project?.name,
      project?.location_name,
    ],
    enabled: !!project && !!accessUser && (activeTab === "miljodata" || activeTab === "livekort"),
    retry: false,
    queryFn: () => {
      const geometry = resolveProjectGeometry(project);
      return buildProjectEnvironmentalContext(
        projectId,
        project?.name ?? "",
        project?.location_name ?? project?.municipality ?? "Danmark",
        project?.municipality ?? "Danmark",
        geometry,
      );
    },
  });
  const environmentalCtx = environmentalQuery.isError ? undefined : environmentalQuery.data;
  // Sites and data sources — DB-backed via suspense query
  const { data: sites } = useSuspenseQuery({
    queryKey: ["sites", projectId],
    queryFn: () => getSitesByProject(projectId),
  });
  const { data: dataSources } = useSuspenseQuery({
    queryKey: ["data-sources", projectId],
    queryFn: () => getDataSourcesByProject(projectId),
  });
  // Geometri: DB-tegnet polygon vinder altid over seed-data. Kun hvis projektet
  // hverken har en gemt polygon eller centroid, falder vi tilbage til seed.
  const geometry = useMemo(() => resolveProjectGeometry(project), [project]);
  // A project has "real" geometry only when a polygon has been drawn or uploaded —
  // a centroid alone (from location name) is not enough to run area-based analyses.
  const hasRealGeometry = validateProjectPolygon(project?.geometry_polygon).valid;
  const mediaQuery = useQuery({
    queryKey: ["project-media", projectId, accessUser?.id, project?.organization_id],
    enabled: !!projectId,
    retry: false,
    throwOnError: false,
    queryFn: async () => {
      const result = await listProjectMedia(projectId);
      if (result.error || result.data === null)
        throw new Error("Projektets medier kunne ikke hentes. Prøv igen senere.");
      return result.data;
    },
  });
  const mediaItems = mediaQuery.data;
  const mediaReady = mediaQuery.isSuccess && !mediaQuery.isError && !mediaQuery.isFetching;
  const mediaNotice = (
    <ProjectMediaAvailabilityNotice
      failed={mediaQuery.isError}
      fetching={mediaQuery.isFetching}
      onRetry={() => void mediaQuery.refetch()}
    />
  );
  const droneUploadsQuery = useQuery({
    queryKey: ["drone-upload-map-overview", projectId],
    queryFn: () => getDroneUploadMapOverview(projectId),
    enabled: !!projectId,
  });
  const droneUploadOverview = droneUploadsQuery.data;
  // Local action state (optimistic UI)
  const [localActions, setLocalActions] = useState<Action[]>(actions);
  const queryClient = useQueryClient();
  // Keep localActions in sync if the underlying query refreshes
  useEffect(() => {
    setLocalActions(actions);
  }, [actions]);
  const [selectedIndicatorId, setSelectedIndicatorId] = useState<string>();
  const linkedIndicatorId = activeTab === "indikatorer" ? search.indicator : undefined;
  const selectedIndicator =
    indicators.find((item) => item.id === (linkedIndicatorId ?? selectedIndicatorId)) ?? null;
  const [indicatorDetailOpen, setIndicatorDetailOpen] = useState(false);
  const [actionFilterSite, setActionFilterSite] = useState<string>("");
  const [actionFilterStatus, setActionFilterStatus] = useState<string>("");
  const [actionFilterPriority, setActionFilterPriority] = useState<string>("");
  const filteredActions = localActions.filter((a) => {
    if (actionFilterSite && a.site_id !== actionFilterSite) return false;
    if (actionFilterStatus && a.status !== actionFilterStatus) return false;
    if (actionFilterPriority && a.priority !== actionFilterPriority) return false;
    return true;
  });
  const openIndicator = (ind: (typeof indicators)[number]) => {
    setSelectedIndicatorId(ind.id);
    setIndicatorDetailOpen(true);
  };
  if (!project) {
    return <div className="p-6 text-center text-muted-foreground">Projekt ikke fundet.</div>;
  }
  const activeDataSourcesCount = dataSources.filter(
    (d) => d.status === "online" || d.status === "partial",
  ).length;
  const syncActions = async (ids: string[], newStatus: string) => {
    // Optimistic UI
    setLocalActions((prev) =>
      prev.map((a) => (ids.includes(a.id) ? { ...a, status: newStatus } : a)),
    );
    if (!isSupabaseConfigured) {
      toast.info("Database ikke konfigureret — kun lokal opdatering");
      return;
    }
    try {
      await Promise.all(
        ids.map((id) =>
          newStatus === "Lukket"
            ? completeAction(id, projectId)
            : newStatus === "I gang"
              ? startAction(id, projectId)
              : updateActionDetails(id, { status: newStatus }, projectId),
        ),
      );
      toast.success(
        newStatus === "Lukket" ? "Handling afsluttet" : `Handling opdateret: ${newStatus}`,
      );
      await queryClient.invalidateQueries({ queryKey: ["actions", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["audit", projectId] });
    } catch (err) {
      toast.error(`Kunne ikke opdatere handling: ${(err as Error).message}`);
      // Roll back optimistic update on failure
      setLocalActions(actions);
    }
  };
  const sensors = mapDevices.devices ?? [];
  // Report preview
  const reportPreview =
    mediaReady && mediaItems !== undefined
      ? generateProjectReportPreview({
          project,
          sites,
          dataSources,
          indicators,
          observations,
          actions: localActions,
          auditEvents,
          evidenceFiles,
          mediaItems,
          sensors,
        })
      : null;
  const nextAction =
    mediaReady && mediaItems !== undefined
      ? getRecommendedNextAction(project, indicators, localActions, mediaItems, sensors)
      : null;
  const sensorActions = suggestSensorActions(sensors);
  const taskFocused = activeTab === "handlinger" && !!search.task;
  return (
    <main
      className={`min-w-0 px-3 pb-16 sm:px-6 max-w-[1200px] w-full mx-auto space-y-4 sm:space-y-5 ${taskFocused ? "pt-0" : "pt-3 sm:pt-6"}`}
    >
      <ProjectHeader
        compact={taskFocused}
        showDescription={activeTab !== "overblik"}
        canEdit={canEdit}
        project={project}
        sitesCount={sites.length}
        activeDataSourcesCount={activeDataSourcesCount}
        actionsCount={localActions.length}
      />
      {editingPurpose && hasPhotoEditorAccess && (
        <EditProjectDialog
          project={project}
          onClose={() => setEditingPurpose(false)}
          onSaved={async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["project-by-slug", slug] }),
              queryClient.invalidateQueries({ queryKey: ["nature-project-summaries"] }),
              queryClient.invalidateQueries({ queryKey: ["municipal-project-list"] }),
              queryClient.invalidateQueries({ queryKey: ["audit", project.id] }),
            ]);
            setEditingPurpose(false);
          }}
        />
      )}

      <ReachJourney
        key={`${accessUser?.id}:${project.organization_id}:${projectId}`}
        actorId={accessUser?.id ?? ""}
        projectId={projectId}
        organizationId={project.organization_id ?? ""}
        projectName={project.name}
        geometry={geometry}
        tab={activeTab}
        task={search.task}
        access={
          actualAccess.isPending
            ? "loading"
            : actualAccess.isError ||
                actualAccess.data?.userId !== accessUser?.id ||
                actualAccess.data?.projectId !== projectId
              ? "denied"
              : actualAccess.isFetching
                ? "checking"
                : canEdit
                  ? "edit"
                  : "read"
        }
        onNavigate={(target) => void navigate({ search: { round: search.round, ...target } })}
      />
      <ProjectTabs tabs={TABS} activeTab={activeTab} showNavigation={false} retainVisitedPanels>
        {(active) => (
          <>
            {active === "arbejde" && (
              <DroneSurveyWorkspace
                project={project}
                selectedRoundId={search.round}
                onSelectRound={(round) =>
                  void navigate({
                    search: { ...search, tab: "arbejde", round },
                    replace: true,
                  })
                }
                onOpenDelivery={() =>
                  void navigate({
                    search: { ...search, tab: "rapporter" },
                    replace: true,
                  })
                }
                photoCount={droneUploadOverview?.receivedDroneUploads}
                onPhotosChanged={async () => {
                  await Promise.all([
                    droneUploadsQuery.refetch(),
                    queryClient.invalidateQueries({ queryKey: ["project-media", projectId] }),
                    queryClient.invalidateQueries({ queryKey: ["survey-round-media-candidates"] }),
                  ]);
                }}
              />
            )}
            {/* ── Overblik ─────────────────────────────────────────────────── */}
            {active === "grundlag" && (
              <PublicBaselinePanel key={project.id} project={project} canPersist={canEdit} />
            )}
            {active === "overblik" && (
              <div className="space-y-5">
                <ProjectJourneyOverview
                  description={project.description}
                  onEditPurpose={canEdit ? () => setEditingPurpose(true) : undefined}
                  onChoose={(id) => void navigate({ search: projectJourneySearch(id, search) })}
                  onOpenReviewQueue={() =>
                    void navigate({
                      search: {
                        tab: "handlinger",
                        round: search.round,
                        taskList: "schedule",
                        reviewOnly: true,
                      },
                    })
                  }
                />
                <details className="rounded-xl border bg-card p-4">
                  <summary className="min-h-11 cursor-pointer py-3 font-medium">
                    Flere projektoplysninger, målinger og aktivitet
                  </summary>
                  <div className="mt-4 space-y-5">
                    {!hasRealGeometry && <GeometryRequiredBanner slug={slug} />}
                    <DroneBeforeIntakeCard
                      slug={slug}
                      projectId={projectId}
                      organizationId={project.organization_id}
                      hasRealGeometry={hasRealGeometry}
                    />
                    {/* Recommended next action */}
                    <Card className="p-4 flex items-center gap-4 bg-primary/5 border-primary/20">
                      <Activity className="h-5 w-5 text-primary shrink-0" />
                      <div>
                        <div className="text-xs text-muted-foreground">Anbefalet næste skridt</div>
                        <div className="text-sm font-medium">{nextAction ?? mediaNotice}</div>
                      </div>
                    </Card>

                    {/* KPI cards */}
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      {indicators.slice(0, 6).map((ind) => (
                        <IndicatorCard key={ind.id} indicator={ind} onClick={openIndicator} />
                      ))}
                    </div>

                    {/* Recent observations */}
                    {observations.length > 0 && (
                      <Card>
                        <CardHeader
                          title="Seneste observationer"
                          subtitle={`${observations.length} observationer hentet`}
                          action={<Pill tone="info">{observations.length}</Pill>}
                        />
                        <div className="px-5 pb-4 divide-y">
                          {observations.slice(0, 5).map((obs) => (
                            <div key={obs.id} className="py-2.5 flex items-center gap-3 text-sm">
                              <span className="text-xs bg-muted rounded px-1.5 py-0.5">
                                {observationTypeLabel(obs.observation_type)}
                              </span>
                              <span className="font-medium">{obs.indicator_key}</span>
                              <span className="tabular-nums">
                                {obs.value !== null ? `${obs.value} ${obs.unit ?? ""}`.trim() : "—"}
                              </span>
                              <span className="text-muted-foreground ml-auto text-xs">
                                {obs.observed_at
                                  ? new Date(obs.observed_at).toLocaleDateString("da-DK")
                                  : "—"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </Card>
                    )}

                    {/* Recent audit */}
                    {auditEvents.length > 0 && (
                      <Card>
                        <CardHeader title="Seneste hændelser" />
                        <div className="px-5 pb-4 divide-y">
                          {auditEvents.slice(0, 5).map((ev) => (
                            <div key={ev.id} className="py-2.5 flex items-start gap-3 text-sm">
                              <span className="text-muted-foreground mt-0.5">
                                <AuditIcon name={auditEventIcon(ev.event_type)} />
                              </span>
                              <div className="flex-1 min-w-0">
                                <div className="font-medium truncate">{ev.title}</div>
                                {ev.actor && (
                                  <div className="text-xs text-muted-foreground">{ev.actor}</div>
                                )}
                              </div>
                              <span className="text-xs text-muted-foreground shrink-0">
                                {new Date(ev.created_at).toLocaleDateString("da-DK")}
                              </span>
                            </div>
                          ))}
                        </div>
                      </Card>
                    )}
                  </div>
                </details>
              </div>
            )}

            {/* ── Sites ──────────────────────────────────────────────────── */}
            {active === "sites" && <SitesPanel projectId={projectId} sites={sites} />}

            {/* ── Datakilder ─────────────────────────────────────────────── */}
            {active === "datakilder" && (
              <DataSourcesPanel projectId={projectId} sites={sites} dataSources={dataSources} />
            )}

            {/* ── Indikatorer ────────────────────────────────────────────── */}
            {active === "indikatorer" && (
              <div className="space-y-4">
                {search.task && (
                  <Link
                    to="/app/projects/$slug"
                    params={{ slug }}
                    search={{
                      tab: "handlinger",
                      task: search.task,
                      work: "plan",
                      round: search.round,
                    }}
                    className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
                  >
                    Tilbage til opgavens arbejdsgrundlag
                  </Link>
                )}
                {linkedIndicatorId && !selectedIndicator && (
                  <p role="status">
                    Den valgte indikator findes ikke på sagen med din aktuelle adgang.
                  </p>
                )}
                <Link
                  to="/app/projects/$slug"
                  params={{ slug }}
                  search={projectViewSearch(search, { kind: "step", id: "sammenligning" })}
                  className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
                >
                  Åbn projektets før- og eftervurdering
                </Link>
                {!hasRealGeometry ? (
                  <GeometryRequiredBanner slug={slug} variant="detailed" />
                ) : (
                  <>
                    <NdviCard
                      projectId={projectId}
                      lat={geometry.centroid?.lat ?? null}
                      lng={geometry.centroid?.lng ?? null}
                    />
                    <BiodiversityCard project={project} />
                    <EnvironmentalCard project={project} />
                  </>
                )}
                {indicators.length === 0 ? (
                  <Card className="py-10 text-center text-sm text-muted-foreground">
                    Ingen indikatorer registreret
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {indicators.map((ind) => (
                      <IndicatorCard key={ind.id} indicator={ind} onClick={openIndicator} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ── Handlinger ─────────────────────────────────────────────── */}
            {active === "handlinger" && (
              <div className="space-y-4">
                {project.organization_id && (
                  <ProjectWorkOrdersWorkspace
                    scope={{ projectId: project.id, organizationId: project.organization_id }}
                    round={search.round}
                    canEdit={canEdit}
                    selectedActionId={search.task}
                    initialView={search.work}
                    initialListView={search.taskList}
                    reviewOnly={!!search.reviewOnly}
                    onReviewOnly={(value) =>
                      void navigate({
                        search: { ...search, reviewOnly: value || undefined },
                        replace: true,
                      })
                    }
                    submissionVersion={search.submissionVersion}
                    onListView={(taskList) =>
                      void navigate({ search: { ...search, taskList }, replace: true })
                    }
                    onSelectAction={(task, view) =>
                      void navigate({
                        search: {
                          ...search,
                          task,
                          work: view ?? search.work,
                          submissionVersion:
                            task === search.task ? search.submissionVersion : undefined,
                        },
                        replace: true,
                      })
                    }
                  />
                )}
                {/* Sensor-derived action suggestions */}
                {sensorActions.length > 0 && (
                  <Card>
                    <CardHeader
                      title="Sensor-anbefalinger"
                      subtitle="Automatisk afledt fra IoT-feltdata"
                      action={<Pill tone="warning">{sensorActions.length} forslag</Pill>}
                    />
                    <div className="px-5 pb-3 divide-y">
                      {sensorActions.map((sa, i) => (
                        <div key={i} className="py-3 flex items-start gap-3">
                          <AlertTriangle
                            className={`h-4 w-4 shrink-0 mt-0.5 ${sa.priority === "Høj" ? "text-destructive" : "text-amber-500"}`}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium">{sa.label}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">{sa.reason}</div>
                          </div>
                          <Pill
                            tone={
                              sa.priority === "Høj"
                                ? "danger"
                                : sa.priority === "Medium"
                                  ? "warning"
                                  : "default"
                            }
                          >
                            {sa.priority}
                          </Pill>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                {/* Project actions from Supabase / seed */}
                <details className="rounded-xl border bg-card p-4">
                  <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
                    Opgaveliste med filtre og status
                  </summary>
                  <p className="mb-3 text-sm text-muted-foreground">
                    De samme projektopgaver i en liste med filtre og statusændringer.
                  </p>
                  <Card>
                    <CardHeader
                      title="Handlinger"
                      subtitle="Åbne og igangværende handlinger"
                      action={
                        <Pill
                          tone={
                            localActions.filter((a) => a.status !== "Lukket").length > 0
                              ? "warning"
                              : "success"
                          }
                        >
                          {localActions.filter((a) => a.status !== "Lukket").length} åbne
                        </Pill>
                      }
                    />

                    {/* Filters */}
                    <div className="px-5 pb-3 flex flex-wrap gap-2 border-b">
                      <select
                        value={actionFilterSite}
                        onChange={(e) => setActionFilterSite(e.target.value)}
                        className="text-xs border rounded-lg px-2 py-1 bg-background"
                      >
                        <option value="">Alle sites</option>
                        {sites.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={actionFilterStatus}
                        onChange={(e) => setActionFilterStatus(e.target.value)}
                        className="text-xs border rounded-lg px-2 py-1 bg-background"
                      >
                        <option value="">Alle statuser</option>
                        <option value="Åben">Åben</option>
                        <option value="I gang">I gang</option>
                        <option value="Lukket">Lukket</option>
                      </select>
                      <select
                        value={actionFilterPriority}
                        onChange={(e) => setActionFilterPriority(e.target.value)}
                        className="text-xs border rounded-lg px-2 py-1 bg-background"
                      >
                        <option value="">Alle prioriteter</option>
                        <option value="Høj">Høj</option>
                        <option value="Medium">Medium</option>
                        <option value="Lav">Lav</option>
                      </select>
                      {(actionFilterSite || actionFilterStatus || actionFilterPriority) && (
                        <button
                          onClick={() => {
                            setActionFilterSite("");
                            setActionFilterStatus("");
                            setActionFilterPriority("");
                          }}
                          className="text-xs text-muted-foreground hover:text-foreground underline"
                        >
                          Nulstil
                        </button>
                      )}
                    </div>

                    <div className="px-5 pb-3">
                      {filteredActions.length === 0 ? (
                        <p className="text-sm text-muted-foreground py-4">
                          Ingen handlinger matcher filter
                        </p>
                      ) : (
                        filteredActions.map((action) => (
                          <ActionItem
                            key={action.id}
                            action={action}
                            siteName={sites.find((s) => s.id === action.site_id)?.name}
                            indicatorLabel={
                              indicators.find((i) => i.id === action.linked_indicator_id)?.label
                            }
                            onStart={(id) => syncActions([id], "I gang")}
                            onComplete={async (id, actualImpact) => {
                              if (actualImpact) {
                                try {
                                  await completeAction(id, projectId, actualImpact);
                                  await queryClient.invalidateQueries({
                                    queryKey: ["actions", projectId],
                                  });
                                  toast.success("Handling afsluttet");
                                } catch (e) {
                                  toast.error((e as Error).message);
                                }
                              } else {
                                await syncActions([id], "Lukket");
                              }
                            }}
                          />
                        ))
                      )}
                    </div>
                    <div className="px-5 pb-5 pt-2 border-t">
                      <CreateActionForm
                        projectId={projectId}
                        sites={sites}
                        indicators={indicators}
                        onCreated={async () => {
                          await queryClient.invalidateQueries({ queryKey: ["actions", projectId] });
                          await queryClient.invalidateQueries({ queryKey: ["audit", projectId] });
                        }}
                      />
                    </div>
                  </Card>
                </details>
              </div>
            )}

            {/* ── Audit trail ────────────────────────────────────────────── */}
            {active === "audit" && (
              <Card>
                <CardHeader
                  title="Revisionsspor"
                  subtitle="Filtrer, søg og eksportér alle projekthændelser"
                  action={<Pill tone="info">{auditEvents.length}</Pill>}
                />
                <div className="px-5 pb-4">
                  <AuditTrailPanel events={auditEvents} projectName={project.name} />
                </div>
              </Card>
            )}

            {/* ── Roller ─────────────────────────────────────────────────── */}
            {active === "roller" && (
              <Card>
                <CardHeader
                  title="Roller & adgang"
                  subtitle="Hvem har adgang til projektet, og hvad kan de gøre"
                />
                <div className="px-5 pb-5">
                  <RollerTab projectId={projectId} />
                </div>
              </Card>
            )}

            {/* ── Dokumentation ──────────────────────────────────────────── */}
            {active === "dokumentation" && (
              <DokumentationTab
                projectId={projectId}
                project={project}
                sites={sites}
                actions={actions}
                indicators={indicators}
                evidenceFiles={evidenceFiles}
              />
            )}

            {/* ── Medier ─────────────────────────────────────────────────── */}
            {active === "medier" && (
              <>
                {!mediaReady && mediaNotice}
                <Link
                  to="/felt"
                  search={{ project: projectId, round: search.round, task: search.task }}
                  className="inline-flex min-h-11 items-center rounded-lg border bg-card px-4 py-2 text-sm font-medium text-primary"
                >
                  Gem projektets feltarbejde på telefonen til offlinebrug
                </Link>
                <div
                  className={`grid min-w-0 gap-5 ${canUploadFieldPhoto ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""}`}
                >
                  {canUploadFieldPhoto && (
                    <div className="min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-3">
                      <ProjectMediaUploadPanel
                        projectId={projectId}
                        fieldPhotosOnly={!hasPhotoEditorAccess}
                        accessPending={actualAccess.isFetching || fieldAccess.isFetching}
                        projectCentroid={geometry.centroid ?? undefined}
                        onUploadComplete={() =>
                          void queryClient.invalidateQueries({
                            queryKey: ["project-media", projectId],
                          })
                        }
                        onDroneBatchImported={() => void droneUploadsQuery.refetch()}
                      />
                    </div>
                  )}
                  <div className="min-w-0 lg:col-start-1 lg:row-start-1">
                    {project.organization_id ? (
                      <ProjectPhotoAtlas
                        key={projectId}
                        actorId={accessUser?.id}
                        initialView={atlasView}
                        onRemember={rememberAtlas}
                        scope={{ organizationId: project.organization_id, projectId }}
                        projectName={project.name}
                        organizationName={currentOrg?.name ?? "Organisation ikke valgt"}
                        purpose={project.description ?? ""}
                        canEdit={canEdit}
                        media={mediaItems ?? []}
                        mediaAvailable={mediaReady}
                      />
                    ) : (
                      <p className="rounded-lg border p-4">
                        Projektet skal tilknyttes en organisation, før fotoatlas kan indlæses og
                        gemmes.
                      </p>
                    )}
                  </div>
                  {geometry.hasValidGeometry && (
                    <div className="min-w-0 rounded-xl overflow-hidden border lg:col-start-1">
                      <ProjectGeometryMap
                        geometry={geometry}
                        projectName={project.name}
                        height={280}
                        mediaItems={
                          mediaReady ? mediaItems?.filter((m) => !!m.coordinates) : undefined
                        }
                      />
                    </div>
                  )}
                  <div className="min-w-0 lg:col-start-1">
                    {mediaReady && mediaItems && <ProjectMediaGallery items={mediaItems} />}
                  </div>
                </div>
              </>
            )}

            {/* ── Rapporter ──────────────────────────────────────────────── */}
            {active === "rapporter" && (
              <div className="space-y-4">
                {project.organization_id && (
                  <>
                    <WorkflowReportPanel
                      scope={{ projectId: project.id, organizationId: project.organization_id }}
                      selectedRoundId={search.round}
                      canEdit={canEdit}
                    />
                    <WorkflowFollowupPanel
                      scope={{ projectId: project.id, organizationId: project.organization_id }}
                      canEdit={canEdit}
                    />
                  </>
                )}
                <MunicipalReportPanel
                  projectId={projectId}
                  selectedRoundId={search.round}
                  onSelectRound={(round) =>
                    void navigate({
                      search: projectViewSearch(
                        { ...search, round },
                        { kind: "tab", id: "rapporter" },
                      ),
                    })
                  }
                />
                <DroneImageInspectionPanel projectId={projectId} />
                <details>
                  <summary className="cursor-pointer text-sm text-muted-foreground">
                    Øvrige projektoversigter og dokumenter
                  </summary>
                  <div className="mt-4 space-y-4">
                    <ProjectReportRecords projectId={projectId} reports={reports} />
                    {reportPreview ? <ReportPreviewCard preview={reportPreview} /> : mediaNotice}
                    <DokumentationTab
                      projectId={projectId}
                      project={project}
                      sites={sites}
                      actions={localActions}
                      indicators={indicators}
                      evidenceFiles={evidenceFiles}
                      delivery
                    />
                  </div>
                </details>
              </div>
            )}

            {/* ── Miljødata ───────────────────────────────────────────────── */}
            {active === "miljodata" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader
                    title="Miljødata"
                    subtitle="Åbne datakilder fra Danmark og EU — preview-analyse baseret på projektlokation"
                  />
                  <div className="px-5 pb-5">
                    {environmentalQuery.isError ? (
                      <div role="alert" className="space-y-2">
                        <p>Miljøkilderne kunne ikke hentes. Status er ukendt.</p>
                        <button
                          type="button"
                          className="min-h-11 underline"
                          disabled={environmentalQuery.isFetching}
                          onClick={() => void environmentalQuery.refetch()}
                        >
                          Hent miljøkilder igen
                        </button>
                      </div>
                    ) : environmentalQuery.isPending ? (
                      <p role="status">Henter miljøkilder…</p>
                    ) : environmentalCtx ? (
                      <ProjectEnvironmentalDashboard ctx={environmentalCtx} />
                    ) : (
                      <p className="text-sm text-muted-foreground py-4">
                        Miljødata ikke tilgængelig.
                      </p>
                    )}
                  </div>
                </Card>
              </div>
            )}

            {/* ── Livekort ────────────────────────────────────────────────── */}
            {active === "livekort" && (
              <div className="space-y-4">
                {!mediaReady && mediaNotice}
                {environmentalQuery.isError && (
                  <div role="alert" className="space-y-2">
                    <p>
                      Miljøkilderne kunne ikke hentes. Kortets projekt- og fotopositioner vises uden
                      nye miljømålinger.
                    </p>
                    <button
                      type="button"
                      className="min-h-11 underline"
                      disabled={environmentalQuery.isFetching}
                      onClick={() => void environmentalQuery.refetch()}
                    >
                      Hent miljøkilder igen
                    </button>
                  </div>
                )}
                <div className="flex justify-end">
                  <Link
                    to="/app/projects/map/$slug"
                    params={{ slug }}
                    className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                  >
                    Åbn fuldt geodata-kort →
                  </Link>
                </div>
                <LiveProjectMap
                  geometry={geometry}
                  projectName={project.name}
                  projectId={projectId}
                  height={500}
                  mediaItems={mediaReady ? mediaItems : undefined}
                  droneUploadPoints={droneUploadOverview?.points ?? []}
                  sensors={mapDevices.points}
                  dmiData={
                    environmentalCtx?.liveData?.weather
                      ? {
                          temperature: environmentalCtx.liveData.weather.temperature,
                          windSpeed: environmentalCtx.liveData.weather.windSpeed,
                          precipitation: environmentalCtx.liveData.weather.precipitation,
                          observedAt: environmentalCtx.liveData.weather.fetchedAt,
                          mode: environmentalCtx.liveData.weather.mode,
                        }
                      : undefined
                  }
                />
                <FieldSensorPanel
                  sensors={mapDevices.devices}
                  status={mapDevices.status}
                  refreshing={mapDevices.refreshing}
                  onRefresh={mapDevices.refresh}
                />
              </div>
            )}
          </>
        )}
      </ProjectTabs>

      <IndicatorDetail
        key={selectedIndicator?.id}
        indicator={selectedIndicator}
        readOnly={!canEdit}
        open={indicatorDetailOpen || !!linkedIndicatorId}
        onOpenChange={(open) => {
          setIndicatorDetailOpen(open);
          if (!open && linkedIndicatorId) {
            void navigate({ search: { ...search, indicator: undefined }, replace: true });
          }
        }}
      />
    </main>
  );
}
// ─── Create-action inline form ────────────────────────────────────────────────
function CreateActionForm({
  projectId,
  sites,
  indicators,
  onCreated,
}: {
  projectId: string;
  sites: Array<{
    id: string;
    name: string;
  }>;
  indicators: Array<{
    id: string;
    label: string;
  }>;
  onCreated: () => void | Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<"Høj" | "Medium" | "Lav">("Medium");
  const [dueDate, setDueDate] = useState("");
  const [owner, setOwner] = useState("");
  const [siteId, setSiteId] = useState("");
  const [actionType, setActionType] = useState("");
  const [linkedIndicatorId, setLinkedIndicatorId] = useState("");
  const [expectedImpact, setExpectedImpact] = useState("");
  const [requiresEvidence, setRequiresEvidence] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (!isSupabaseConfigured) {
      toast.error("Database ikke konfigureret");
      return;
    }
    setSubmitting(true);
    try {
      await createAction({
        project_id: projectId,
        title: title.trim(),
        priority,
        due_date: dueDate || undefined,
        owner: owner.trim() || undefined,
        site_id: siteId || null,
        action_type: actionType.trim() || null,
        linked_indicator_id: linkedIndicatorId || null,
        expected_impact: expectedImpact.trim() || null,
        requires_evidence: requiresEvidence,
      });
      toast.success("Handling oprettet");
      setTitle("");
      setDueDate("");
      setOwner("");
      setPriority("Medium");
      setSiteId("");
      setActionType("");
      setLinkedIndicatorId("");
      setExpectedImpact("");
      setRequiresEvidence(false);
      setExpanded(false);
      await onCreated();
    } catch (err) {
      toast.error(`Kunne ikke oprette handling: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2 pt-3">
      <div className="text-xs font-medium text-muted-foreground">Opret ny handling</div>
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Titel på handling"
        className="w-full text-sm border rounded-lg px-3 py-2 bg-background"
        required
      />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as "Høj" | "Medium" | "Lav")}
          className="text-sm border rounded-lg px-3 py-2 bg-background"
        >
          <option value="Høj">Høj prioritet</option>
          <option value="Medium">Medium prioritet</option>
          <option value="Lav">Lav prioritet</option>
        </select>
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="text-sm border rounded-lg px-3 py-2 bg-background"
        />
        <input
          type="text"
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          placeholder="Ansvarlig (valgfri)"
          className="text-sm border rounded-lg px-3 py-2 bg-background"
        />
      </div>

      {expanded && (
        <div className="space-y-2 pt-2 border-t">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="text-sm border rounded-lg px-3 py-2 bg-background"
            >
              <option value="">Intet site</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={actionType}
              onChange={(e) => setActionType(e.target.value)}
              placeholder="Type (fx pleje, monitorering)"
              className="text-sm border rounded-lg px-3 py-2 bg-background"
            />
          </div>
          <select
            value={linkedIndicatorId}
            onChange={(e) => setLinkedIndicatorId(e.target.value)}
            className="w-full text-sm border rounded-lg px-3 py-2 bg-background"
          >
            <option value="">Ingen tilknyttet indikator</option>
            {indicators.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={expectedImpact}
            onChange={(e) => setExpectedImpact(e.target.value)}
            placeholder="Forventet effekt (fx +5% dækning)"
            className="w-full text-sm border rounded-lg px-3 py-2 bg-background"
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={requiresEvidence}
              onChange={(e) => setRequiresEvidence(e.target.checked)}
            />
            <span>Kræv evidens før afslutning</span>
          </label>
        </div>
      )}

      <div className="flex justify-between items-center">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-xs text-muted-foreground hover:text-foreground underline"
        >
          {expanded ? "Skjul flere felter" : "Flere felter"}
        </button>
        <button
          type="submit"
          disabled={submitting || !title.trim()}
          className="text-xs bg-primary text-primary-foreground rounded-lg px-3 py-1.5 hover:bg-primary/90 disabled:opacity-50 transition-colors"
        >
          {submitting ? "Opretter…" : "Opret handling"}
        </button>
      </div>
    </form>
  );
}
// ─── GeometryRequiredBanner ──────────────────────────────────────────────────
// Shown when a project has no polygon defined. All area-based analyses
// (NDVI, biodiversity, environmental) require this before running.
function GeometryRequiredBanner({
  slug,
  variant = "compact",
}: {
  slug: string;
  variant?: "compact" | "detailed";
}) {
  return (
    <Card
      className={`border-amber-400/40 bg-amber-50/60 dark:bg-amber-500/5 ${variant === "detailed" ? "p-6" : "p-4"}`}
    >
      <div className="flex items-start gap-4">
        <div className="h-10 w-10 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
          <MapPin className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold">Projektområde mangler</div>
          <p className="text-sm text-muted-foreground mt-1">
            {variant === "detailed"
              ? "Afgræns projektet på kortet eller med GeoJSON. Hent derefter offentlige data under Grundlag og kontrollér dækning og kvalitet før analyse."
              : "Definér projektets afgrænsning som grundlag for kildehentning og verifikation."}
          </p>
          <div className="mt-3">
            <Link
              to="/app/projects/geometry/$slug"
              params={{ slug }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition"
            >
              <MapPin className="h-3.5 w-3.5" />
              Definér projektområde
            </Link>
          </div>
        </div>
      </div>
    </Card>
  );
}
function DroneBeforeIntakeCard({
  slug,
  projectId,
  organizationId,
  hasRealGeometry,
}: {
  slug: string;
  projectId: string;
  organizationId: string | null;
  hasRealGeometry: boolean;
}) {
  const { orgId, selectOrg } = useAuth();
  return (
    <Card className="border-primary/25 bg-primary/5 p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Images className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold">Start vandløbets FØR-dokumentation</div>
            <p className="mt-1 text-sm text-muted-foreground">
              Bind projektområdet og de originale dronebilleder sammen, før grødeskæringen
              dokumenteres.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 ${
                  hasRealGeometry
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                }`}
              >
                {hasRealGeometry && <CheckCircle2 className="h-3.5 w-3.5" />}
                1. Projektområde {hasRealGeometry ? "gemt" : "mangler"}
              </span>
              <span className="inline-flex items-center rounded-full bg-muted px-2 py-1 text-muted-foreground">
                2. Upload FØR-dronefotos
              </span>
            </div>
          </div>
        </div>

        {hasRealGeometry ? (
          <Link
            to="/app/connect/upload"
            search={{ project: projectId } as never}
            onClick={() => {
              if (organizationId && organizationId !== orgId) selectOrg(organizationId);
            }}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90"
          >
            <Images className="h-4 w-4" />
            Upload FØR-dronefotos
          </Link>
        ) : (
          <Link
            to="/app/projects/geometry/$slug"
            params={{ slug }}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-primary/30 bg-background px-4 py-2 text-sm font-medium text-primary transition hover:bg-primary/10"
          >
            <MapPin className="h-4 w-4" />
            Definér område først
          </Link>
        )}
      </div>
    </Card>
  );
}
// ─── Dokumentation Tab ────────────────────────────────────────────────────────
function DokumentationTab({
  projectId,
  project,
  sites,
  actions,
  indicators,
  evidenceFiles,
  delivery = false,
}: {
  projectId: string;
  project: import("@/lib/supabase/types").Project;
  sites: import("@/lib/supabase/types").Site[];
  actions: Action[];
  indicators: import("@/lib/supabase/types").Indicator[];
  evidenceFiles: import("@/lib/supabase/types").EvidenceFile[];
  delivery?: boolean;
}) {
  const { data: documents = [] } = useQuery({
    queryKey: ["documents", projectId],
    queryFn: () => listDocuments(projectId),
    enabled: !!projectId,
  });
  // Evidence count per action (from linked evidence files via report_id? we use action_evidence via action id)
  // For lightweight scoring, we approximate: count evidenceFiles.length grouped none — use action.completed_at + evidenceFiles length.
  const evidenceCountByAction: Record<string, number> = {};
  for (const f of evidenceFiles) {
    // Only counts project-level evidence; per-action evidence would need action_evidence table fetch.
    // For scoring, we credit each recent action if project has any evidence file.
    void f;
  }
  const hasAnyEvidence = evidenceFiles.length > 0;
  for (const a of actions) {
    evidenceCountByAction[a.id] = hasAnyEvidence ? 1 : 0;
  }
  const score = computeDocumentationScore({
    project,
    sites,
    actions,
    indicators,
    documents,
    evidenceCountByAction,
  });
  return (
    <div className="space-y-4">
      {delivery && (
        <Card className="p-5">
          <h3 className="font-semibold">Afleveringen er endnu ikke klar</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            PDF-knappen henter en foreløbig projektkladde. Den samlede rapport med daterede kilder,
            fotonoter, faglig godkendelse og en låst rapportversion er stadig under udvikling.
          </p>
        </Card>
      )}
      <div className={delivery ? "space-y-4" : "grid lg:grid-cols-[1fr_360px] gap-4"}>
        <Card>
          <CardHeader
            title={delivery ? "Projektkladde og eksisterende dokumenter" : "Genererede dokumenter"}
            subtitle={
              delivery
                ? "En kladde kræver fortsat kontrol før aflevering"
                : "Rapporter, notater og eksporter til myndigheder og partnere"
            }
            action={
              <div className="flex items-center gap-2">
                <Pill tone="info">{documents.length}</Pill>
                <GenerateReportDialog
                  project={project}
                  sites={sites}
                  actions={actions}
                  indicators={indicators}
                />
              </div>
            }
          />
          <div className="px-5 pb-4">
            <DocumentList projectId={projectId} />
          </div>
        </Card>
        {!delivery && (
          <Card>
            <CardHeader
              title="Dokumentationsscore"
              subtitle="Hvor komplet er projektets dokumentation"
            />
            <div className="px-5 pb-5">
              <DocumentationScore score={score} />
            </div>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader
          title="Evidensfiler"
          subtitle="Certifikater og bilag tilknyttet projektet"
          action={<Pill tone="info">{evidenceFiles.length}</Pill>}
        />
        <div className="px-5 pb-4">
          <EvidenceList files={evidenceFiles} />
        </div>
      </Card>
      <Card className="p-5">
        <EvidenceUploadForm projectId={projectId} />
      </Card>
    </div>
  );
}
// ─── Roller Tab ───────────────────────────────────────────────────────────────
function RollerTab({ projectId }: { projectId: string }) {
  const { user } = useAuth();
  const userId = user?.id;
  const { data: role } = useQuery({
    queryKey: ["my-project-role", projectId, userId],
    queryFn: () => (userId ? getMyProjectRole(projectId, userId) : Promise.resolve(null)),
    enabled: !!projectId && !!userId,
  });
  const permissions = permissionsFor(role ?? null);
  return (
    <ProjectMembersPanel projectId={projectId} currentUserId={userId} permissions={permissions} />
  );
}
