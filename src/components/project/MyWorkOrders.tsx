import { WorkspaceGuide } from "@/components/WorkspaceGuide";
import { programPageGuide } from "@/lib/program-map";
import { useRef, useState } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { getFieldJobAccess } from "@/lib/field-job-access.functions";
import {
  claimProjectWorkOrderPool,
  listCurrentUserWorkOrders,
  openCurrentUserWorkOrderLink,
} from "@/lib/work-order-assignments.functions";
import { assignmentModeLabels, type MyWorkOrder } from "@/lib/work-order-assignments";
import { workOrderStatusLabels } from "@/lib/work-order-lifecycle";
import { scheduleLabel } from "@/lib/work-order-schedule-label";
import { WorkOrderPlanSummary } from "./WorkOrderPlanSummary";
import { MyWorkOrderMap } from "./MyWorkOrderMap";
import type { ManagerMapViewport } from "./ManagerWorkOrderMap";
import { WorkOrderStatusPanel } from "./WorkOrderStatusPanel";
import { WorkOrderEvidencePanel } from "./WorkOrderEvidencePanel";
import { ScannedEquipmentReservations } from "./ScannedEquipmentReservations";
import { EquipmentCustodyActions } from "./EquipmentCustodyActions";
import { EquipmentServiceJournal } from "./EquipmentServiceJournal";
import { FieldWorkOrderEquipment } from "./FieldWorkOrderEquipment";
import { FieldWorkOrderDirections } from "./FieldWorkOrderDirections";
import { WorkOrderVisitResults } from "./WorkOrderVisitResults";
import { WorkOrderMaterials } from "./WorkOrderMaterials";
import { WorkOrderTimePanel } from "./WorkOrderTimePanel";
import { PhotoInvitationList, WorkOrderPhotoRoom } from "./WorkOrderPhotoRoom";
import { WorkOrderSubmissionPanel } from "./WorkOrderSubmissionPanel";
import { CaseCustomerPanel } from "./CaseCustomerPanel";
const button =
  "inline-flex min-h-11 items-center justify-center rounded-xl border px-4 py-2 text-sm font-medium disabled:opacity-50";

const taskFilters = [
  ["all", "Alle"],
  ["active", "Aktive"],
  ["waiting", "Afventer"],
  ["cancelled", "Aflyste"],
] as const;

const boardLanes = [
  { id: "open", label: "Åbne", color: "bg-muted text-foreground" },
  {
    id: "started",
    label: "I gang",
    color: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100",
  },
  {
    id: "performed",
    label: "Udført",
    color: "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-100",
  },
  {
    id: "submitted",
    label: "Afleveret",
    color: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-100",
  },
  {
    id: "approved",
    label: "Godkendt",
    color: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-100",
  },
  {
    id: "waiting",
    label: "Afventer",
    color: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  },
  { id: "cancelled", label: "Aflyste", color: "bg-muted text-muted-foreground" },
  { id: "unknown", label: "Status ikke oplyst", color: "bg-muted text-muted-foreground" },
] as const;

function boardLaneFor(task: MyWorkOrder): (typeof boardLanes)[number]["id"] {
  if (task.cancelled || task.task_status === "cancelled") return "cancelled";
  if (task.waiting_for_prerequisites) return "waiting";
  if (!task.task_status) return "unknown";
  switch (task.task_status) {
    case "started":
    case "performed":
    case "submitted":
    case "approved":
      return task.task_status;
    default:
      return "open";
  }
}

function WorkOrderBoard({
  items,
  onOpen,
  locked,
}: {
  items: MyWorkOrder[];
  onOpen: (id: string) => void;
  locked: boolean;
}) {
  return (
    <section
      className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      aria-label="Opgavetavle"
    >
      {boardLanes.map(({ id, label, color }) => {
        const tasks = items.filter((task) => boardLaneFor(task) === id);
        if ((id === "waiting" || id === "cancelled" || id === "unknown") && tasks.length === 0)
          return null;
        return (
          <section key={id} aria-label={label} className="min-w-0 rounded-xl border bg-muted/30">
            <h2 className={`rounded-t-xl px-3 py-2 text-sm font-semibold ${color}`}>
              {label} <span className="font-normal">· {tasks.length} vist</span>
            </h2>
            {tasks.length ? (
              <ul className="space-y-2 p-2">
                {tasks.map((task) => (
                  <li key={task.action_id}>
                    <button
                      type="button"
                      className="block min-h-11 w-full rounded-lg border bg-card p-3 text-left hover:border-primary/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                      disabled={locked}
                      onClick={() => onOpen(task.action_id)}
                    >
                      <span className="block font-medium">{task.plan.title}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {scheduleLabel({
                          start: task.plan.plannedStart,
                          end: task.plan.plannedEnd,
                          visitTime: task.plan.visitTime,
                        })}
                        {task.plan.locationNote && ` · ${task.plan.locationNote}`}
                      </span>
                      {task.task_status && id !== "waiting" && id !== "cancelled" && (
                        <span className="mt-2 inline-block rounded-md bg-muted px-2 py-1 text-xs">
                          {workOrderStatusLabels[task.task_status]}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-3 text-sm text-muted-foreground">Ingen opgaver i visningen</p>
            )}
          </section>
        );
      })}
    </section>
  );
}

export function MyWorkOrders({
  photoActionId,
  photoReport,
  linkedActionId,
  linkedBookingId,
  scannedEquipmentId,
  completionIntent = false,
}: {
  photoActionId?: string;
  photoReport?: "punkt" | "sag";
  linkedActionId?: string;
  linkedBookingId?: string;
  scannedEquipmentId?: string;
  completionIntent?: boolean;
} = {}) {
  const { user, session, loading, authError } = useAuth();
  // The room authenticates every server read/write itself. A cached session can
  // reopen just this actor's local drafts while the organization list is offline.
  if (photoActionId && session?.user.id) {
    return (
      <WorkOrderPhotoRoom
        key={[session.user.id, photoActionId, photoReport].join(":")}
        actorId={session.user.id}
        actionId={photoActionId}
        report={photoReport}
      />
    );
  }
  if (loading)
    return (
      <p role="status" className="p-4">
        Kontrollerer din adgang…
      </p>
    );
  if (authError)
    return (
      <p role="alert" className="p-4">
        Din adgang kunne ikke kontrolleres. Log ind igen.
      </p>
    );
  if (!user)
    return (
      <main className="mx-auto max-w-xl space-y-4 p-4">
        <h1 className="text-2xl font-semibold">Mine opgaver</h1>
        <Link
          to="/login"
          search={{
            next: photoActionId
              ? "/opgaver?foto=" +
                encodeURIComponent(photoActionId) +
                (photoReport ? "&rapport=" + photoReport : "")
              : linkedActionId
                ? "/opgaver?job=" +
                  encodeURIComponent(linkedActionId) +
                  (completionIntent ? "&mode=finish" : "") +
                  (linkedBookingId ? "&booking=" + encodeURIComponent(linkedBookingId) : "")
                : scannedEquipmentId
                  ? "/opgaver?equipment=" + encodeURIComponent(scannedEquipmentId)
                  : "/opgaver",
          }}
          className={button}
        >
          Log ind for at se dine opgaver
        </Link>
      </main>
    );
  if (photoActionId)
    return (
      <WorkOrderPhotoRoom
        key={[user.id, photoActionId, photoReport].join(":")}
        actorId={user.id}
        actionId={photoActionId}
        report={photoReport}
      />
    );
  if (linkedActionId) {
    return (
      <LinkedMyWorkOrder
        key={user.id + ":" + linkedActionId}
        actorId={user.id}
        actionId={linkedActionId}
        bookingId={linkedBookingId}
        completionIntent={completionIntent}
      />
    );
  }
  if (scannedEquipmentId)
    return (
      <ScannedEquipmentReservations
        key={user.id + ":" + scannedEquipmentId}
        actorId={user.id}
        equipmentId={scannedEquipmentId}
      />
    );
  return <MyTasks key={user.id} actorId={user.id} />;
}
function LinkedMyWorkOrder({
  actorId,
  actionId,
  bookingId,
  completionIntent,
}: {
  actorId: string;
  actionId: string;
  bookingId?: string;
  completionIntent: boolean;
}) {
  const load = useServerFn(openCurrentUserWorkOrderLink);
  const [editors, setEditors] = useState<Set<string>>(() => new Set());
  useBlocker({ shouldBlockFn: () => editors.size > 0, enableBeforeUnload: editors.size > 0 });
  const linked = useQuery({
    queryKey: ["my-work-orders", actorId, "link", actionId],
    queryFn: () => load({ data: { expectedActorId: actorId, actionId } }),
    retry: false,
    refetchOnWindowFocus: editors.size === 0,
    refetchOnReconnect: editors.size === 0,
  });

  return (
    <main className="mx-auto min-h-dvh max-w-3xl space-y-4 p-3 pb-12 sm:p-6">
      <h1 className="text-2xl font-semibold">Mine opgaver</h1>
      <Link
        to="/opgaver"
        search={{ job: undefined, mode: undefined, booking: undefined }}
        disabled={editors.size > 0}
        className={button}
      >
        ← Tilbage til opgavelisten
      </Link>
      {linked.isPending && <p role="status">Henter opgaven…</p>}
      {linked.isError && (
        <p role="alert">
          Opgaven kunne ikke hentes.{" "}
          <button type="button" className={button} onClick={() => void linked.refetch()}>
            Prøv igen
          </button>
        </p>
      )}
      {linked.isSuccess && !linked.data && (
        <p role="status">Opgaven er ikke tilgængelig for din konto.</p>
      )}
      {linked.isSuccess && linked.data && bookingId && (
        <section
          aria-label="Scannet materielreservation"
          className="space-y-2 rounded-xl border p-3"
        >
          <h2 className="font-semibold">Scannet materielreservation</h2>
          <EquipmentCustodyActions
            key={bookingId}
            bookingId={bookingId}
            actionId={actionId}
            actorId={actorId}
            scope={{
              organizationId: linked.data.organization_id,
              projectId: linked.data.project_id,
            }}
            disabled={editors.size > 0}
            showReservation
          />
          <EquipmentServiceJournal
            key={bookingId + "-service"}
            bookingId={bookingId}
            actionId={actionId}
            actorId={actorId}
            scope={{
              organizationId: linked.data.organization_id,
              projectId: linked.data.project_id,
            }}
            disabled={editors.size > 0}
          />
        </section>
      )}
      {linked.isSuccess && linked.data && (
        <TaskCard
          task={linked.data}
          completionIntent={completionIntent}
          actorId={actorId}
          active
          onOpen={() => undefined}
          locked={editors.size > 0}
          onEditing={(value) =>
            setEditors((old) => {
              const next = new Set(old);
              if (value) next.add(actionId);
              else next.delete(actionId);
              return next;
            })
          }
        />
      )}
    </main>
  );
}

function MyTasks({ actorId }: { actorId: string }) {
  const load = useServerFn(listCurrentUserWorkOrders);
  const [editors, setEditors] = useState<Set<string>>(() => new Set());
  const [activeTaskId, setActiveTask] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "board" | "map">("list");
  const [mapViewport, setMapViewport] = useState<ManagerMapViewport | null>(null);
  const [filter, setFilter] = useState<(typeof taskFilters)[number][0]>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useBlocker({
    shouldBlockFn: () => editors.size > 0,
    enableBeforeUnload: editors.size > 0,
  });
  const tasks = useInfiniteQuery({
    queryKey: ["my-work-orders", actorId, filter, search],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      load({
        data: {
          expectedActorId: actorId,
          afterActionId: pageParam,
          pageSize: 20,
          filter,
          search: search || undefined,
        },
      }),
    getNextPageParam: (page) => page.nextAfterActionId ?? undefined,
    retry: false,
    refetchOnWindowFocus: editors.size === 0,
    refetchOnReconnect: editors.size === 0,
  });
  const items = tasks.isError ? [] : (tasks.data?.pages.flatMap((page) => page.items) ?? []);
  const showBoard = view === "board" && !activeTaskId;
  const showMap = view === "map" && !activeTaskId;
  return (
    <main
      className={`mx-auto min-h-dvh space-y-4 p-3 pb-12 sm:p-6 [overflow-wrap:anywhere] ${showBoard || showMap ? "max-w-6xl" : "max-w-3xl"}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Mine opgaver</h1>
        <button
          className={button}
          disabled={tasks.isFetching || editors.size > 0}
          onClick={() => void tasks.refetch()}
        >
          {tasks.isFetching ? "Henter…" : "Opdater opgaver"}
        </button>
      </header>
      {!activeTaskId && <PhotoInvitationList actorId={actorId} />}
      {!activeTaskId && <WorkspaceGuide {...programPageGuide("/opgaver")!} />}
      {!activeTaskId && (
        <div role="group" aria-label="Visning af mine opgaver" className="flex gap-2">
          <button
            type="button"
            className={
              button + (view === "list" ? " bg-primary text-primary-foreground" : " bg-card")
            }
            aria-pressed={view === "list"}
            disabled={editors.size > 0}
            onClick={() => setView("list")}
          >
            Liste
          </button>
          <button
            type="button"
            className={
              button + (view === "board" ? " bg-primary text-primary-foreground" : " bg-card")
            }
            aria-pressed={view === "board"}
            disabled={editors.size > 0}
            onClick={() => setView("board")}
          >
            Kanban
          </button>
          <button
            type="button"
            className={
              button + (view === "map" ? " bg-primary text-primary-foreground" : " bg-card")
            }
            aria-pressed={view === "map"}
            disabled={editors.size > 0}
            onClick={() => setView("map")}
          >
            Kort
          </button>
        </div>
      )}
      {!activeTaskId && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
          }}
        >
          <label className="min-w-0 flex-1 text-sm font-medium">
            Find opgave efter titel
            <input
              type="search"
              maxLength={120}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              className="mt-1 block min-h-11 w-full rounded-xl border bg-background px-3 text-base"
            />
          </label>
          <button type="submit" className={button}>
            Søg
          </button>
          {search && (
            <button
              type="button"
              className={button}
              onClick={() => {
                setSearchInput("");
                setSearch("");
              }}
            >
              Ryd søgning
            </button>
          )}
        </form>
      )}
      {!activeTaskId && (
        <div role="group" aria-label="Filtrér mine opgaver" className="flex flex-wrap gap-2">
          {taskFilters.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={
                button + (filter === value ? " bg-primary text-primary-foreground" : " bg-card")
              }
              aria-pressed={filter === value}
              disabled={editors.size > 0}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {activeTaskId && (
        <button
          type="button"
          className={button}
          disabled={editors.size > 0}
          onClick={() => {
            setActiveTask(null);
            if (view === "board" || view === "map") void tasks.refetch();
          }}
        >
          {view === "board"
            ? "← Tilbage til opgavetavlen"
            : view === "map"
              ? "← Tilbage til opgavekortet"
              : "← Tilbage til opgavelisten"}
        </button>
      )}
      {!!editors.size && (
        <p role="status" className="text-sm">
          Gem eller fortryd din kladde, før du opdaterer listen eller overtager en anden opgave.
        </p>
      )}
      <Link
        to="/select"
        disabled={editors.size > 0}
        className="inline-flex min-h-11 items-center text-sm underline"
      >
        Åbn projektoversigten
      </Link>
      {tasks.isPending && <p role="status">Henter dine opgaver…</p>}
      {tasks.isError && (
        <p role="alert" className="rounded-xl border border-destructive p-3">
          {tasks.error.message} Listen kunne ikke opdateres. Tryk på “Opdater opgaver” for at prøve
          igen.
        </p>
      )}
      {tasks.isSuccess && !items.length && (
        <p role="status" className="rounded-xl border p-4">
          {search
            ? `Ingen opgaver matcher “${search}” i den valgte visning.`
            : filter === "all"
              ? "Du har ingen tildelte opgaver med en gemt plan."
              : "Du har ingen opgaver med den valgte status."}
        </p>
      )}
      {showBoard && items.length > 0 && (
        <WorkOrderBoard items={items} onOpen={setActiveTask} locked={editors.size > 0} />
      )}
      {showMap && items.length > 0 && (
        <MyWorkOrderMap
          actorId={actorId}
          items={items}
          hasMore={!!tasks.hasNextPage}
          onOpen={setActiveTask}
          viewport={mapViewport}
          onViewport={setMapViewport}
        />
      )}
      {items.map((task) => (
        <div
          key={task.action_id}
          hidden={
            showBoard || showMap || (activeTaskId !== null && activeTaskId !== task.action_id)
          }
        >
          <TaskCard
            task={task}
            actorId={actorId}
            active={activeTaskId === task.action_id}
            onOpen={() => setActiveTask(task.action_id)}
            locked={editors.size > 0}
            onEditing={(value) =>
              setEditors((old) => {
                const next = new Set(old);
                if (value) next.add(task.action_id);
                else next.delete(task.action_id);
                return next;
              })
            }
          />
        </div>
      ))}
      {!activeTaskId && tasks.hasNextPage && !tasks.isError && (
        <button
          className={button}
          disabled={tasks.isFetching || editors.size > 0}
          onClick={() => void tasks.fetchNextPage()}
        >
          {tasks.isFetchingNextPage ? "Henter…" : "Hent flere opgaver"}
        </button>
      )}
    </main>
  );
}
function TaskCard({
  task,
  actorId,
  locked,
  onEditing,
  active,
  onOpen,
  completionIntent = false,
}: {
  task: MyWorkOrder;
  completionIntent?: boolean;
  actorId: string;
  locked: boolean;
  onEditing: (value: boolean) => void;
  active: boolean;
  onOpen: () => void;
}) {
  const canExecute = task.can_execute && !task.cancelled;
  const canPlan = task.can_plan && !task.cancelled;
  const claim = useServerFn(claimProjectWorkOrderPool),
    cache = useQueryClient();
  const loadFieldAccess = useServerFn(getFieldJobAccess);
  const fieldAccess = useQuery({
    queryKey: ["field-job-access", actorId, task.project_id],
    queryFn: () => loadFieldAccess({ data: { projectId: task.project_id } }),
    enabled: active && canExecute && !task.waiting_for_prerequisites,
    retry: false,
    refetchOnWindowFocus: !locked,
    refetchOnReconnect: !locked,
  });
  const canContributeField =
    active &&
    canExecute &&
    !task.waiting_for_prerequisites &&
    fieldAccess.isSuccess &&
    !fieldAccess.isFetching &&
    fieldAccess.data.userId === actorId &&
    fieldAccess.data.projectId === task.project_id &&
    fieldAccess.data.canContribute;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [statusOpened, setStatusOpened] = useState(false),
    [editing, setEditing] = useState(false);
  const [evidenceOpened, setEvidenceOpened] = useState(false),
    [evidenceEditing, setEvidenceEditing] = useState(false);
  const [submissionOpened, setSubmissionOpened] = useState(false),
    [submissionEditing, setSubmissionEditing] = useState(false),
    [timeOpened, setTimeOpened] = useState(false),
    [timeEditing, setTimeEditing] = useState(false);
  const [materialsOpened, setMaterialsOpened] = useState(false);
  const [materialsEditing, setMaterialsEditing] = useState(false);
  const [visitEditing, setVisitEditing] = useState(false);
  const statusDetails = useRef<HTMLDetailsElement>(null);
  const statusSummary = useRef<HTMLElement>(null);
  const submissionDetails = useRef<HTMLDetailsElement>(null);
  const submissionSummary = useRef<HTMLElement>(null);
  const completionTarget =
    canExecute && !task.waiting_for_prerequisites
      ? task.task_status === "performed" || task.task_status === "returned"
        ? "submission"
        : task.task_status === "started" ||
            task.task_status === "reopened" ||
            task.task_status === "assigned"
          ? "status"
          : null
      : null;
  function openCompletionPanel() {
    if (completionTarget === "submission") {
      if (!submissionDetails.current) return;
      submissionDetails.current.open = true;
      setSubmissionOpened(true);
      submissionSummary.current?.focus();
    } else if (completionTarget === "status") {
      if (!statusDetails.current) return;
      statusDetails.current.open = true;
      setStatusOpened(true);
      statusSummary.current?.focus();
    }
  }
  const nestedLocks = useRef(new Set<string>());
  function reportEditing(part: string, value: boolean) {
    if (value) nestedLocks.current.add(part);
    else nestedLocks.current.delete(part);
    onEditing(nestedLocks.current.size > 0);
  }
  const inFlight = useRef(false),
    attempt = useRef<{ signature: string; requestId: string } | null>(null);
  async function take() {
    if (inFlight.current || !task.can_claim || task.cancelled || locked || !active) return;
    inFlight.current = true;
    setBusy(true);
    reportEditing("claim", true);
    setError("");
    setMessage("");
    try {
      const input = {
        organizationId: task.organization_id,
        projectId: task.project_id,
        actionId: task.action_id,
        expectedActorId: actorId,
        expectedVersion: task.assignment_version,
        planVersionId: task.plan_version_id,
      };
      const signature = JSON.stringify(input);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, requestId: crypto.randomUUID() };
      await claim({ data: { ...input, requestId: attempt.current.requestId } });
      setMessage("Du har overtaget opgaven.");
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["my-work-orders", actorId] }),
        cache.invalidateQueries({ queryKey: ["work-order-lifecycle", actorId] }),
        cache.invalidateQueries({ queryKey: ["work-order-log", actorId] }),
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Opgaven kunne ikke overtages. Prøv igen.");
    } finally {
      inFlight.current = false;
      setBusy(false);
      reportEditing("claim", false);
    }
  }
  return (
    <article className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
      <h2 className="text-lg font-semibold">{task.plan.title}</h2>
      {active && (
        <Link
          to="/opgaver"
          search={{ foto: task.action_id }}
          className="inline-block py-2 underline"
        >
          Fælles fotodokumentation
        </Link>
      )}
      <p className="text-sm font-medium">
        {task.task_status ? workOrderStatusLabels[task.task_status] : "Status ikke oplyst"}
        {` · Arbejdsgrundlag version ${task.plan_version}`}
      </p>
      <p className="text-sm">
        {task.assignment_mode ? assignmentModeLabels[task.assignment_mode] : "Direkte opgaveadgang"}
        {task.assignment_mode === "pool"
          ? task.claimed_by === actorId
            ? " · Overtaget af dig"
            : task.claimed_by
              ? " · Overtaget"
              : " · Ledig"
          : ""}
      </p>
      <dl aria-label="Planlagt tid og sted" className="space-y-1 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium">
            {task.plan.plannedEnd ? "Planlagt periode" : "Planlagt start"}
          </dt>
          <dd>
            {scheduleLabel({
              start: task.plan.plannedStart,
              end: task.plan.plannedEnd,
              visitTime: task.plan.visitTime,
            })}
          </dd>
        </div>
        {task.plan.locationNote && (
          <div>
            <dt className="font-medium">Sted</dt>
            <dd className="line-clamp-2 [overflow-wrap:anywhere]">{task.plan.locationNote}</dd>
          </div>
        )}
      </dl>
      {task.cancelled && (
        <p className="rounded-xl border bg-muted px-3 py-2 text-sm font-medium">
          Aflyst. Se instruktion og historik ved at åbne opgaven.
        </p>
      )}
      {!task.cancelled && task.waiting_for_prerequisites && (
        <p className="rounded-xl border border-amber-600/40 bg-amber-50 px-3 py-2 text-sm font-medium dark:bg-amber-950">
          Afventer forudsætninger. Arbejdet kan startes, når de er udført.
        </p>
      )}
      {!active && (
        <button
          type="button"
          className={button + " w-full bg-primary text-primary-foreground"}
          disabled={locked}
          onClick={onOpen}
        >
          Åbn opgave
        </button>
      )}
      <div hidden={!active} className="space-y-3">
        <section aria-label="Opgavens instruktion" className="space-y-2 rounded-xl bg-muted/40 p-3">
          <h3 className="font-medium">Det skal du gøre</h3>
          <p className="whitespace-pre-wrap text-sm">
            {task.plan.instructions ||
              "Der er endnu ikke angivet en instruktion. Kontakt projektansvarlig, før arbejdet udføres."}
          </p>
        </section>
        {active && (
          <CaseCustomerPanel
            actorId={actorId}
            organizationId={task.organization_id}
            projectId={task.project_id}
            actionId={task.action_id}
          />
        )}
        {active && canExecute && !task.waiting_for_prerequisites && (
          <>
            {fieldAccess.isFetching && (
              <p role="status" className="text-sm">
                Kontrollerer adgang til feltregistrering…
              </p>
            )}
            {fieldAccess.isError && (
              <div role="alert" className="space-y-2 rounded-xl border p-3 text-sm">
                <p>
                  Adgangen til feltregistrering kunne ikke kontrolleres. Prøv igen med
                  netforbindelse.
                </p>
                <button
                  type="button"
                  className={button}
                  disabled={locked || busy || fieldAccess.isFetching}
                  onClick={() => void fieldAccess.refetch()}
                >
                  Kontrollér feltadgang igen
                </button>
              </div>
            )}
            {fieldAccess.isSuccess && !fieldAccess.isFetching && !canContributeField && (
              <p role="status" className="rounded-xl border p-3 text-sm">
                Feltregistrering er ikke tilgængelig med din aktuelle adgang til sagen. Du kan
                fortsat læse instruktioner og den dokumentation, du har adgang til. Kontakt den
                projektansvarlige, hvis du skal registrere fotos og jobkort.
              </p>
            )}
          </>
        )}
        {completionIntent && (
          <section
            aria-label="Færdigmelding fra jobkort"
            className="space-y-2 rounded-xl border bg-card p-3"
          >
            <h3 className="font-semibold">Færdigmelding fra jobkort</h3>
            {completionTarget ? (
              <>
                <p className="text-sm">
                  {task.task_status === "assigned"
                    ? "Jobbet skal påbegyndes, før du kan registrere det som udført."
                    : "Åbn næste trin, og kontrollér oplysningerne, før du gemmer."}
                </p>
                <button
                  type="button"
                  className={button}
                  disabled={locked || busy}
                  onClick={openCompletionPanel}
                >
                  {completionTarget === "submission"
                    ? "Fortsæt til aflevering"
                    : task.task_status === "assigned"
                      ? "Fortsæt til start af jobbet"
                      : "Fortsæt til udført status"}
                </button>
              </>
            ) : (
              <p className="text-sm">
                {task.waiting_for_prerequisites
                  ? "Jobbet afventer en forudsætning."
                  : "Der er ingen færdigmeldingshandling tilgængelig med jobbets aktuelle status og din adgang."}
              </p>
            )}
          </section>
        )}
        {(canPlan || canExecute) && (
          <section
            aria-labelledby={`workflow-${task.action_id}`}
            className="space-y-3 rounded-xl border p-3"
          >
            <h3 id={`workflow-${task.action_id}`} className="font-semibold">
              Udfør og aflever
            </h3>
            <ol className="list-decimal space-y-2 pl-5 marker:text-sm marker:text-muted-foreground">
              {canContributeField && (
                <>
                  <li>
                    <Link
                      to="/felt"
                      search={{ project: task.project_id, task: task.action_id }}
                      className={
                        button +
                        " w-full justify-start gap-2 bg-primary text-left text-primary-foreground"
                      }
                      disabled={locked || busy}
                    >
                      Fotos og jobkort på opgaven
                    </Link>
                  </li>
                  <li>
                    <Link
                      to="/app/projects/$slug"
                      params={{ slug: task.project_id }}
                      search={{ step: "udfoerelse", task: task.action_id, work: "execution" }}
                      className={button + " w-full justify-start gap-2 text-left"}
                      disabled={locked || busy}
                    >
                      Registrér udført arbejde
                    </Link>
                  </li>
                </>
              )}
              {canPlan && !canContributeField && (
                <li>
                  <Link
                    to="/app/projects/$slug"
                    params={{ slug: task.project_id }}
                    search={{ tab: "handlinger", task: task.action_id, work: "plan" }}
                    className={button + " w-full justify-start text-left"}
                    disabled={locked || busy}
                  >
                    Åbn arbejdsgrundlag
                  </Link>
                </li>
              )}
              {canExecute && !task.waiting_for_prerequisites && (
                <li>
                  <button
                    type="button"
                    className={button + " w-full justify-start gap-2 text-left"}
                    disabled={locked || busy}
                    onClick={() => {
                      if (!submissionDetails.current) return;
                      submissionDetails.current.open = true;
                      setSubmissionOpened(true);
                      submissionSummary.current?.focus();
                    }}
                  >
                    Gå til aflevering
                  </button>
                </li>
              )}
            </ol>
          </section>
        )}
        {canExecute && (
          <div className="space-y-2 rounded-xl border p-3">
            <p className="text-sm">
              {task.waiting_for_prerequisites
                ? "Du kan følge opgaven i logbogen, mens du venter."
                : "Når du har læst instruktionen, kan du opdatere status og skrive noter i logbogen."}
            </p>
            <button
              type="button"
              className={button}
              disabled={locked || busy}
              onClick={() => {
                if (!statusDetails.current) return;
                statusDetails.current.open = true;
                setStatusOpened(true);
                statusSummary.current?.focus();
              }}
            >
              Gå til status og logbog
            </button>
          </div>
        )}
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Se arbejdsgrundlag</summary>
          <WorkOrderPlanSummary row={{ plan: task.plan, version: task.plan_version }} />
        </details>
        {active && canExecute && (
          <FieldWorkOrderEquipment
            scope={{ organizationId: task.organization_id, projectId: task.project_id }}
            actorId={actorId}
            actionId={task.action_id}
          />
        )}
        {active && (task.plan.siteId || !!task.plan.visitStops?.length) && (
          <FieldWorkOrderDirections
            actorId={actorId}
            projectId={task.project_id}
            planVersionId={task.plan_version_id}
            plan={task.plan}
          />
        )}
        {active && (task.plan.siteId || !!task.plan.visitStops?.length) && (
          <WorkOrderVisitResults
            key={task.plan_version_id}
            scope={{ organizationId: task.organization_id, projectId: task.project_id }}
            actorId={actorId}
            actionId={task.action_id}
            planVersionId={task.plan_version_id}
            planVersion={task.plan_version}
            plan={task.plan}
            canWrite={canExecute}
            disabled={(locked && !visitEditing) || busy}
            onEditing={(value) => {
              setVisitEditing(value);
              reportEditing("visits", value);
            }}
          />
        )}
        {task.can_claim && !task.cancelled && (
          <button
            className={button + " bg-primary text-primary-foreground"}
            disabled={busy || locked}
            onClick={() => void take()}
          >
            {busy ? "Overtager…" : "Overtag opgaven"}
          </button>
        )}
        <details
          ref={statusDetails}
          onToggle={(e) => {
            if (e.currentTarget.open) setStatusOpened(true);
          }}
        >
          <summary
            ref={statusSummary}
            className="min-h-11 cursor-pointer py-2 font-medium"
            onClick={(e) => {
              if (locked && !editing) e.preventDefault();
            }}
          >
            Status og logbog
          </summary>
          {statusOpened && (
            <fieldset
              disabled={(locked && !editing) || busy}
              className="min-w-0"
              aria-label="Opgavens status og noter"
            >
              <WorkOrderStatusPanel
                scope={{
                  actionId: task.action_id,
                  organizationId: task.organization_id,
                  projectId: task.project_id,
                }}
                actorId={actorId}
                onEditing={(value) => {
                  setEditing(value);
                  reportEditing("status", value);
                }}
              />
            </fieldset>
          )}
        </details>
        <details
          onToggle={(event) => {
            if (event.currentTarget.open) setEvidenceOpened(true);
          }}
        >
          <summary
            className="min-h-11 cursor-pointer py-2 font-medium"
            onClick={(event) => {
              if (locked && !evidenceEditing) event.preventDefault();
            }}
          >
            {canContributeField ? "Dokumentation" : "Se dokumentation"}
          </summary>
          {evidenceOpened && (
            <fieldset disabled={(locked && !evidenceEditing) || busy} className="min-w-0">
              <WorkOrderEvidencePanel
                scope={{ organizationId: task.organization_id, projectId: task.project_id }}
                actorId={actorId}
                actionId={task.action_id}
                canContribute={canContributeField}
                onEditing={(value) => {
                  setEvidenceEditing(value);
                  reportEditing("evidence", value);
                }}
              />
            </fieldset>
          )}
        </details>
        <details
          ref={submissionDetails}
          onToggle={(event) => {
            if (event.currentTarget.open) setSubmissionOpened(true);
          }}
        >
          <summary
            ref={submissionSummary}
            className="min-h-11 cursor-pointer py-2 font-medium"
            onClick={(event) => {
              if (locked && !submissionEditing) event.preventDefault();
            }}
          >
            {canExecute ? "Aflevering og historik" : "Se afleveringsversioner"}
          </summary>
          {submissionOpened && (
            <fieldset disabled={(locked && !submissionEditing) || busy} className="min-w-0">
              <WorkOrderSubmissionPanel
                scope={{ organizationId: task.organization_id, projectId: task.project_id }}
                actorId={actorId}
                actionId={task.action_id}
                readOnly={!canExecute}
                allowReviewInReadOnly={!task.cancelled}
                onEditing={(value) => {
                  setSubmissionEditing(value);
                  reportEditing("submission", value);
                }}
              />
            </fieldset>
          )}
        </details>
        {(canExecute || timeOpened) && (
          <details
            onToggle={(event) => {
              if (event.currentTarget.open) setTimeOpened(true);
            }}
          >
            <summary
              className="min-h-11 cursor-pointer py-2 font-medium"
              onClick={(event) => {
                if (locked && !timeEditing) event.preventDefault();
              }}
            >
              Registrér arbejdstid
            </summary>
            {timeOpened && (
              <fieldset disabled={(locked && !timeEditing) || busy} className="min-w-0">
                <WorkOrderTimePanel
                  scope={{ organizationId: task.organization_id, projectId: task.project_id }}
                  actorId={actorId}
                  actionId={task.action_id}
                  canWrite={canExecute}
                  onEditing={(value) => {
                    setTimeEditing(value);
                    reportEditing("time", value);
                  }}
                />
              </fieldset>
            )}
          </details>
        )}
        {(canExecute || materialsOpened) && (
          <details
            onToggle={(event) => {
              if (event.currentTarget.open) setMaterialsOpened(true);
            }}
          >
            <summary
              className="min-h-11 cursor-pointer py-2 font-medium"
              onClick={(event) => {
                if (locked && !materialsEditing) event.preventDefault();
              }}
            >
              Registrér materialeforbrug
            </summary>
            {materialsOpened && (
              <fieldset disabled={(locked && !materialsEditing) || busy} className="min-w-0">
                <WorkOrderMaterials
                  scope={{ organizationId: task.organization_id, projectId: task.project_id }}
                  actorId={actorId}
                  actionId={task.action_id}
                  canWrite={canExecute}
                  onEditing={(value) => {
                    setMaterialsEditing(value);
                    reportEditing("materials", value);
                  }}
                />
              </fieldset>
            )}
          </details>
        )}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </div>
    </article>
  );
}
