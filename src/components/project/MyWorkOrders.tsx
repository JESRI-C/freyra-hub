import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Camera,
  CheckCheck,
  ClipboardCheck,
  Columns3,
  List,
  Map as MapIcon,
  MapPin,
  NotebookPen,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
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
import { WorkOrderSubmissionPanel } from "./WorkOrderSubmissionPanel";
import { CaseCustomerPanel } from "./CaseCustomerPanel";
const button =
  "inline-flex min-h-11 items-center justify-center rounded-xl border px-4 py-2 text-sm font-medium disabled:opacity-50";

const taskViews = [
  ["list", "Liste", List],
  ["map", "Kort", MapIcon],
  ["board", "Kanban", Columns3],
] as const;

// A suggestion can only navigate to an existing panel. The panel checks the
// current server state and user permissions before any change is made.
function nextStep(task: MyWorkOrder, canAddPhotos: boolean) {
  if (task.cancelled || task.task_status === "cancelled" || task.waiting_for_prerequisites)
    return null;
  if (task.task_status === "submitted")
    return {
      target: "submission",
      label: task.can_review ? "Se afleveringen" : "Afventer gennemgang",
      hint: task.can_review
        ? "Se versionen og bilagene, før du tager stilling."
        : "Du kan se den version, der er sendt til gennemgang.",
    };
  if (task.task_status === "approved")
    return {
      target: "submission",
      label: "Se den godkendte version",
      hint: "Find dokumentationen, der lå til grund for godkendelsen.",
    };
  if (!task.can_execute) return null;
  switch (task.task_status) {
    case "returned":
      return {
        target: "submission",
        label: "Se hvad du skal rette",
        hint: "Læs begrundelsen, så du ved, hvad der mangler før næste aflevering.",
      };
    case "reopened":
      return {
        target: "submission",
        label: "Se hvad du skal rette",
        hint: "Se den tidligere aflevering, og ret dokumentationen eller det udførte arbejde.",
      };
    case "performed":
      return {
        target: "submission",
        label: "Klargør aflevering",
        hint: "Kontrollér arbejdet og billederne, inden du sender dem til gennemgang.",
      };
    case "assigned":
      return task.plan.instructions?.trim()
        ? {
            target: "status",
            label: "Registrér start",
            hint: "Læs instruktionen, og registrér tidspunktet, når du går i gang.",
          }
        : null;
    case "started":
      return canAddPhotos
        ? {
            target: "photo",
            label: "Dokumentér arbejdet",
            hint: "Åbn kamera og jobkort, så billederne bliver knyttet til denne opgave.",
          }
        : { target: "status", label: "Følg arbejdet", hint: "Se status og noter i logbogen." };
    default:
      return null;
  }
}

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

function plannedStation(plan: MyWorkOrder["plan"]) {
  const section = plan.watercourse;
  if (!section) return null;
  const { stationFromM: from, stationToM: to } = section;
  if (from == null && to == null) return null;
  // Preserve survey precision and direction. An unknown endpoint is not zero.
  const metres = (value: number) => String(value).replace(".", ",");
  if (from == null) return `Station til ${metres(to!)} m`;
  if (to == null) return `Station fra ${metres(from)} m`;
  return `Station ${metres(from)} til ${metres(to)} m`;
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
                        })}
                        {plannedStation(task.plan) && ` · ${plannedStation(task.plan)}`}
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
  linkedActionId,
  linkedBookingId,
  scannedEquipmentId,
  completionIntent = false,
}: {
  linkedActionId?: string;
  linkedBookingId?: string;
  scannedEquipmentId?: string;
  completionIntent?: boolean;
} = {}) {
  const { user, loading, authError } = useAuth();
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
            next: linkedActionId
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
  const loadSelected = useServerFn(openCurrentUserWorkOrderLink);
  const [editors, setEditors] = useState<Set<string>>(() => new Set());
  const [activeTaskId, setActiveTask] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "board" | "map">("list");
  const [mapViewport, setMapViewport] = useState<ManagerMapViewport | null>(null);
  const [filter, setFilter] = useState<(typeof taskFilters)[number][0]>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchField = useRef<HTMLInputElement>(null);
  const previousTask = useRef<string | null>(null);
  const listRoot = useRef<HTMLElement>(null);
  useEffect(() => {
    if (searchOpen) searchField.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    if (!activeTaskId && previousTask.current && listRoot.current) {
      const source =
        view === "list"
          ? Array.from(
              listRoot.current.querySelectorAll<HTMLButtonElement>("button[data-open-task]"),
            ).find((button) => button.dataset.openTask === previousTask.current)
          : undefined;
      (
        source ??
        listRoot.current.querySelector<HTMLButtonElement>(
          'button[data-task-view][aria-pressed="true"]',
        )
      )?.focus();
    }
    previousTask.current = activeTaskId;
  }, [activeTaskId, view]);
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
  // A successful status change can remove the open job from the active filter.
  // Read that exact job through the authorized link instead of retaining a stale card.
  const leftFilter =
    tasks.isSuccess &&
    !!activeTaskId &&
    (filter !== "all" || !!search) &&
    !items.some((item) => item.action_id === activeTaskId);
  const selected = useQuery({
    queryKey: ["my-work-orders", actorId, "outside-filter", activeTaskId],
    queryFn: () => loadSelected({ data: { expectedActorId: actorId, actionId: activeTaskId! } }),
    enabled: leftFilter,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: editors.size === 0,
    refetchOnReconnect: editors.size === 0,
  });
  const selectedTask =
    leftFilter &&
    selected.isSuccess &&
    !selected.isFetching &&
    selected.data?.action_id === activeTaskId &&
    selected.data?.user_id === actorId
      ? selected.data
      : null;
  const showBoard = view === "board" && !activeTaskId;
  const showMap = view === "map" && !activeTaskId;
  return (
    <main
      ref={listRoot}
      className={`mx-auto min-h-dvh space-y-4 p-3 pb-12 sm:p-6 [overflow-wrap:anywhere] ${showBoard || showMap ? "max-w-6xl" : "max-w-3xl"}`}
    >
      <header className="flex items-center justify-between gap-2">
        <h1 className={activeTaskId ? "sr-only" : "text-3xl tracking-tight"}>Mine opgaver</h1>
        {activeTaskId && (
          <button
            type="button"
            className="min-h-11 text-left text-sm font-medium text-primary hover:underline disabled:opacity-50"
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
        <div className="flex items-center gap-1">
          {!activeTaskId && (
            <button
              type="button"
              aria-expanded={searchOpen}
              aria-controls="task-search"
              title="Søg efter opgave"
              aria-label="Søg efter opgave"
              className="inline-flex size-11 items-center justify-center rounded-full text-primary hover:bg-muted aria-expanded:bg-secondary"
              onClick={() => setSearchOpen(!searchOpen)}
            >
              {searchOpen ? <X size={20} aria-hidden /> : <Search size={20} aria-hidden />}
            </button>
          )}
          <button
            type="button"
            title="Opdater opgaver"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full text-sm font-medium text-primary hover:bg-muted disabled:opacity-60 sm:px-3"
            disabled={tasks.isFetching || editors.size > 0}
            onClick={() => void tasks.refetch()}
          >
            <RefreshCw size={18} aria-hidden className={tasks.isFetching ? "animate-spin" : ""} />
            <span className="sr-only sm:not-sr-only">
              {tasks.isFetching ? "Henter…" : "Opdater opgaver"}
            </span>
          </button>
        </div>
      </header>
      {!activeTaskId && (
        <div className="space-y-2">
          <div
            role="group"
            aria-label="Visning af mine opgaver"
            className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1"
          >
            {taskViews.map(([value, name, Icon]) => (
              <button
                key={value}
                type="button"
                data-task-view={value}
                aria-pressed={view === value}
                className="inline-flex min-h-11 flex-wrap items-center justify-center gap-1.5 rounded-lg text-sm font-medium hover:bg-card/70 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                disabled={editors.size > 0}
                onClick={() => setView(value)}
              >
                <Icon size={17} aria-hidden />
                {name}
              </button>
            ))}
          </div>
          <form
            id="task-search"
            hidden={!searchOpen}
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(searchInput.trim());
            }}
          >
            <div className="flex gap-2">
              <label className="min-w-0 flex-1">
                <span className="sr-only">Find opgave efter titel</span>
                <input
                  type="search"
                  maxLength={120}
                  value={searchInput}
                  ref={searchField}
                  placeholder="Find opgave efter titel"
                  onChange={(event) => setSearchInput(event.target.value)}
                  className="block min-h-11 w-full rounded-xl border bg-card px-3 text-base"
                />
              </label>
              <button type="submit" className={button + " bg-primary text-primary-foreground"}>
                Søg
              </button>
            </div>
          </form>
          {search && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-secondary px-3 text-sm">
              <span>Viser “{search}”</span>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-1 font-medium text-primary"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                }}
              >
                Ryd søgning
                <X aria-hidden size={15} />
              </button>
            </div>
          )}
          <div
            role="group"
            aria-label="Filtrér mine opgaver"
            className="flex flex-wrap items-center justify-between gap-1 border-b sm:justify-start sm:gap-4"
          >
            {taskFilters.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="min-h-11 min-w-11 border-b-2 border-transparent px-1 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:font-semibold aria-pressed:text-primary sm:px-2"
                aria-pressed={filter === value}
                disabled={editors.size > 0}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
            {tasks.isSuccess && (
              <span
                role="status"
                className="ml-auto hidden text-sm text-muted-foreground sm:inline"
              >
                {items.length} {items.length === 1 ? "opgave" : "opgaver"}{" "}
                {tasks.hasNextPage ? "indlæst" : "vist"}
              </span>
            )}
          </div>
        </div>
      )}
      {!!editors.size && (
        <p role="status" className="text-sm">
          Gem eller fortryd din kladde, før du opdaterer listen eller overtager en anden opgave.
        </p>
      )}
      {tasks.isPending && <p role="status">Henter dine opgaver…</p>}
      {tasks.isError && (
        <p role="alert" className="rounded-xl border border-destructive p-3">
          {tasks.error.message} Listen kunne ikke opdateres. Tryk på “Opdater opgaver” for at prøve
          igen.
        </p>
      )}
      {leftFilter && selected.isFetching && <p role="status">Henter opgavens nye status…</p>}
      {leftFilter && selected.isError && (
        <div role="alert">
          Opgaven kunne ikke hentes.{" "}
          <button type="button" className={button} onClick={() => void selected.refetch()}>
            Prøv igen
          </button>
        </div>
      )}
      {tasks.isSuccess &&
        activeTaskId &&
        !items.some((item) => item.action_id === activeTaskId) &&
        (!leftFilter || (selected.isSuccess && !selected.isFetching && !selectedTask)) && (
          <p role="status">Opgaven vises ikke længere i dette udvalg.</p>
        )}
      {tasks.isSuccess && !activeTaskId && !items.length && (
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
      {(selectedTask ? [...items, selectedTask] : items).map((task) => (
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
      <Link
        to="/select"
        disabled={editors.size > 0}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline underline-offset-4"
      >
        Åbn projektoversigten
        <ArrowRight size={16} aria-hidden />
      </Link>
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
  const canExecute = task.can_execute && !task.cancelled && task.task_status !== "cancelled";
  const canPlan = task.can_plan && !task.cancelled && task.task_status !== "cancelled";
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
  function openPanel(target: "status" | "submission" | null) {
    if (target === "submission") {
      if (!submissionDetails.current) return;
      submissionDetails.current.open = true;
      setSubmissionOpened(true);
      submissionSummary.current?.focus();
    } else if (target === "status") {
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
  const step = nextStep(task, canContributeField);
  const attention = task.task_status === "returned" || task.task_status === "reopened";
  const cancelled = task.cancelled || task.task_status === "cancelled";
  const statusText = cancelled
    ? "Aflyst"
    : task.waiting_for_prerequisites
      ? "Afventer"
      : task.task_status
        ? workOrderStatusLabels[task.task_status]
        : "Status ikke oplyst";
  const showPrimary = active && !completionIntent && step;
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useEffect(() => {
    if (active) heading.current?.focus();
  }, [active]);
  const actions: { name: string; element: React.ReactElement }[] = [];
  function actionStyle(name: string) {
    return (
      button +
      " w-full gap-2 text-left " +
      (showPrimary && step?.target === name
        ? "min-h-12 border-transparent bg-primary text-primary-foreground hover:bg-primary/90"
        : "justify-start bg-card hover:bg-muted")
    );
  }
  if (canContributeField) {
    actions.push(
      {
        name: "photo",
        element: (
          <Link
            key="photo"
            to="/felt"
            search={{ project: task.project_id, task: task.action_id }}
            className={actionStyle("photo")}
            disabled={locked || busy}
          >
            <Camera size={18} aria-hidden className="shrink-0" />
            Fotos og jobkort på opgaven
          </Link>
        ),
      },
      {
        name: "execution",
        element: (
          <Link
            key="execution"
            to="/app/projects/$slug"
            params={{ slug: task.project_id }}
            search={{ step: "udfoerelse", task: task.action_id, work: "execution" }}
            className={actionStyle("execution")}
            disabled={locked || busy}
          >
            <ClipboardCheck size={18} aria-hidden className="shrink-0" />
            Registrér udført arbejde
          </Link>
        ),
      },
    );
  } else if (canPlan) {
    actions.push({
      name: "plan",
      element: (
        <Link
          key="plan"
          to="/app/projects/$slug"
          params={{ slug: task.project_id }}
          search={{ tab: "handlinger", task: task.action_id, work: "plan" }}
          className={actionStyle("plan")}
          disabled={locked || busy}
        >
          Åbn arbejdsgrundlag
        </Link>
      ),
    });
  }
  if (canExecute)
    actions.push({
      name: "status",
      element: (
        <button
          key="status"
          type="button"
          className={actionStyle("status")}
          disabled={locked || busy}
          onClick={() => openPanel("status")}
        >
          <NotebookPen aria-hidden size={18} className="shrink-0" />
          Gå til status og logbog
        </button>
      ),
    });
  if ((canExecute || step?.target === "submission") && !task.waiting_for_prerequisites)
    actions.push({
      name: "submission",
      element: (
        <button
          key="submission"
          type="button"
          className={actionStyle("submission")}
          disabled={locked || busy}
          onClick={() => openPanel("submission")}
        >
          <ArrowRight size={18} aria-hidden className="shrink-0" />
          Gå til aflevering
        </button>
      ),
    });
  const primaryAction = actions.find(({ name }) => name === step?.target)?.element;
  return (
    <article
      className={
        "relative min-w-0 rounded-2xl border bg-card shadow-soft " +
        (active
          ? "space-y-3 p-4 sm:p-5"
          : "space-y-2 px-4 pt-4 pb-1 hover:border-primary/50 sm:px-5")
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span
          className={
            "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold " +
            (cancelled
              ? "bg-muted text-muted-foreground"
              : attention || task.waiting_for_prerequisites
                ? "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100"
                : "bg-secondary text-primary")
          }
        >
          {task.task_status === "approved" && !cancelled && !task.waiting_for_prerequisites && (
            <CheckCheck size={15} aria-hidden />
          )}
          {statusText}
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {task.assignment_mode === "person"
            ? "Personlig tildeling"
            : task.assignment_mode
              ? assignmentModeLabels[task.assignment_mode]
              : "Direkte opgaveadgang"}
          {task.assignment_mode === "pool"
            ? task.claimed_by === actorId
              ? " · Overtaget af dig"
              : task.claimed_by
                ? " · Overtaget"
                : " · Ledig"
            : ""}
        </span>
      </div>
      <h2
        tabIndex={-1}
        ref={heading}
        id={headingId}
        className="w-fit scroll-mt-24 rounded-sm text-[1.4rem] leading-tight sm:text-2xl"
      >
        {task.plan.title}
      </h2>
      <dl aria-label="Planlagt tid og sted" className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {plannedStation(task.plan) && (
          <div className="min-w-0 break-words">
            <dt className="sr-only">Planlagt strækning</dt>
            <dd>{plannedStation(task.plan)}</dd>
          </div>
        )}
        {task.plan.locationNote && (
          <div className="flex min-w-0 items-start gap-2">
            <dt>
              <MapPin size={16} aria-hidden className="mt-0.5 text-primary" />
              <span className="sr-only">Sted</span>
            </dt>
            <dd className={active ? "" : "line-clamp-2"}>{task.plan.locationNote}</dd>
          </div>
        )}
        <div className="flex items-start gap-2">
          <dt>
            <CalendarDays size={16} aria-hidden className="mt-0.5 text-primary" />
            <span className="sr-only">
              {task.plan.plannedEnd ? "Planlagt periode" : "Planlagt start"}
            </span>
          </dt>
          <dd>{scheduleLabel({ start: task.plan.plannedStart, end: task.plan.plannedEnd })}</dd>
        </div>
      </dl>
      {cancelled && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          Aflyst. Du kan stadig læse instruktionen og historikken.
        </p>
      )}
      {!cancelled && task.waiting_for_prerequisites && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950">
          Afventer forudsætninger. Du kan starte, når de er opfyldt.
        </p>
      )}
      {!active && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 border-t">
          <p className="text-sm text-muted-foreground">
            {step && task.task_status !== "started"
              ? step.label
              : task.task_status === "started" && canExecute && !task.waiting_for_prerequisites
                ? "Fortsæt arbejdet"
                : ""}
          </p>
          <button
            type="button"
            className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold text-primary after:absolute after:inset-0 after:rounded-2xl hover:underline focus-visible:after:ring-2 focus-visible:after:ring-primary disabled:opacity-50"
            aria-describedby={headingId}
            data-open-task={task.action_id}
            disabled={locked}
            onClick={onOpen}
          >
            Åbn opgave
            <ArrowRight size={17} aria-hidden />
          </button>
        </div>
      )}
      <div hidden={!active} className="space-y-3">
        <section aria-label="Opgavens instruktion" className="space-y-1 border-t pt-3">
          <h3 className="font-semibold">Det skal du gøre</h3>
          <p className="whitespace-pre-wrap text-sm leading-6">
            {task.plan.instructions?.trim() ||
              "Der er endnu ikke angivet en instruktion. Kontakt projektansvarlig, før arbejdet udføres."}
          </p>
        </section>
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
                  onClick={() => openPanel(completionTarget)}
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
        {(canPlan || canExecute || step?.target === "submission") && (
          <section aria-label="Udfør og aflever" className="space-y-2">
            {showPrimary && (
              <div className="rounded-xl bg-secondary p-3 sm:p-4">
                <h3 className="font-semibold text-primary">{showPrimary.label}</h3>
                <p className="mb-3 mt-1 text-sm leading-5">{showPrimary.hint}</p>
                {primaryAction}
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2">
              {!showPrimary && primaryAction}
              {actions.filter(({ name }) => name !== step?.target).map(({ element }) => element)}
            </div>
          </section>
        )}
        {active && (
          <CaseCustomerPanel
            actorId={actorId}
            organizationId={task.organization_id}
            projectId={task.project_id}
            actionId={task.action_id}
          />
        )}
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Se arbejdsgrundlag</summary>
          <p className="text-sm text-muted-foreground">
            Arbejdsgrundlag version {task.plan_version}
          </p>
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
        {task.can_claim && !cancelled && (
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
                allowReviewInReadOnly={!cancelled}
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
