import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowUpRight,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  CirclePause,
  ClipboardCheck,
  FileText,
  FolderOpen,
  MapPinned,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Undo2,
  Users,
  X,
} from "lucide-react";
import { listManagerWorkOrders } from "@/lib/manager-work-orders.functions";
import {
  emptyManagerWorkOrderFilters,
  MANAGER_SELECTION_CHANGED_MESSAGE,
  type ManagerWorkOrder,
  type ManagerWorkOrderFilters,
  type ManagerWorkOrderPage,
} from "@/lib/manager-work-orders";
import {
  clearDashboardReturn,
  readDashboardReturn,
  saveDashboardReturn,
  type DashboardView,
} from "@/lib/dashboard-return";
import { currentPlanningDay, planningDateLabel } from "@/lib/manager-work-order-planning";
import {
  dashboardCount,
  dashboardAssignment,
  dashboardDestination,
  dashboardDistribution,
  dashboardLabels,
  matchesDashboardFilter,
  overdue,
  type DashboardFilter,
} from "@/lib/dashboard-orders";

type Scope = { actorId: string; organizationId: string };
const focus =
  " focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary scroll-mt-20";
const control = "min-h-11 rounded-lg border bg-card px-3 text-sm hover:border-primary " + focus;
const tiles = [
  ["submitted", ClipboardCheck, "bg-emerald-100 text-emerald-900"],
  ["returned", Undo2, "bg-orange-100 text-orange-900"],
  ["waiting", CirclePause, "bg-amber-100 text-amber-900"],
  ["approved", CheckCheck, "bg-sky-100 text-sky-900"],
] as const;

function useDashboardOrders(
  { actorId, organizationId }: Scope,
  filters: ManagerWorkOrderFilters,
  order: DashboardView["order"],
  enabled = true,
) {
  const load = useServerFn(listManagerWorkOrders);
  return useInfiniteQuery({
    queryKey: ["manager-work-orders", actorId, organizationId, "dashboard", order, filters],
    enabled,
    initialPageParam: { cursor: null as string | null, selectionToken: null as string | null },
    queryFn: ({ pageParam, signal }) =>
      load({
        data: {
          organizationId,
          expectedActorId: actorId,
          filters,
          order,
          pageSize: 50,
          ...pageParam,
        },
        signal,
      }),
    getNextPageParam: (page) =>
      page.nextCursor
        ? { cursor: page.nextCursor, selectionToken: page.selectionToken }
        : undefined,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
}

function Distribution({ page }: { page: ManagerWorkOrderPage }) {
  const rows = dashboardDistribution(page);
  const total = page.totals.matchingJobs;
  let offset = 0;
  return (
    <section aria-label="Fordeling af job" className="rounded-2xl border bg-card p-5 shadow-soft">
      <h2 className="font-semibold">Fordeling af job</h2>
      <div className="relative mx-auto my-5 size-36">
        <svg viewBox="0 0 120 120" className="-rotate-90" aria-hidden="true">
          <circle cx="60" cy="60" r="52" stroke="var(--muted)" strokeWidth="13" fill="none" />
          {total > 0 &&
            rows.map((row) => {
              const start = offset;
              const size = (row.count * 100) / total;
              offset += size;
              return (
                row.count > 0 && (
                  <circle
                    key={row.label}
                    cx="60"
                    cy="60"
                    r="52"
                    pathLength="100"
                    stroke={row.color}
                    strokeWidth="13"
                    fill="none"
                    strokeDasharray={Math.max(size - 0.42, size * 0.9) + " 100"}
                    strokeDashoffset={-start}
                  />
                )
              );
            })}
        </svg>
        <div className="absolute inset-0 grid place-content-center text-center">
          <strong className="text-3xl tabular-nums">{total.toLocaleString("da-DK")}</strong>
          <span className="text-xs text-muted-foreground">job i alt</span>
        </div>
      </div>
      <dl className="space-y-2.5 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start justify-between gap-3">
            <dt className="flex gap-2">
              <i
                aria-hidden
                className="mt-1.5 size-2.5 shrink-0 rounded-full"
                style={{ background: row.color }}
              />
              {row.label}
            </dt>
            <dd className="font-semibold tabular-nums">{row.count}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 border-t pt-3 text-xs leading-5 text-muted-foreground">
        Hvert job tæller én gang her. Et job, der afventer, kan også have en status øverst.
      </p>
    </section>
  );
}

const JobRow = memo(function JobRow({
  job,
  today,
  index,
  repeatedTitle,
}: {
  job: ManagerWorkOrder;
  today: string;
  index: number;
  repeatedTitle: boolean;
}) {
  const { slug, search, label } = dashboardDestination(job);
  const status = job.task_status ?? "untracked";
  const waiting = job.blocked || job.waiting_for_prerequisites;
  const late = overdue(job, today);
  const color =
    status === "submitted"
      ? "bg-emerald-100 text-emerald-900"
      : status === "returned" || status === "reopened"
        ? "bg-orange-100 text-orange-900"
        : status === "approved"
          ? "bg-sky-100 text-sky-900"
          : "bg-muted";
  const place = job.site_name || job.location_note;
  const accessibleName = repeatedTitle
    ? [job.title, job.project_name, place, "række " + (index + 1)].filter(Boolean).join(" · ")
    : job.title;
  return (
    <li
      data-index={index}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-4 text-sm hover:bg-secondary/40 focus-within:bg-secondary/40 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,.8fr)_2rem] xl:px-5 [overflow-wrap:anywhere]"
    >
      <div className="min-w-0">
        <Link
          id={"dashboard-job-" + job.action_id}
          aria-label={repeatedTitle ? accessibleName : undefined}
          to="/app/projects/$slug"
          params={{ slug }}
          search={search}
          className={
            "rounded text-base font-semibold leading-5 text-foreground hover:text-primary hover:underline" +
            focus
          }
        >
          {job.title}
        </Link>
        <div className="mt-1 text-sm leading-5 text-muted-foreground">
          {job.project_name}
          {place && " · " + place}
        </div>
      </div>
      <div className="col-start-1 row-start-2 text-sm xl:col-auto xl:row-auto">
        <div>{dashboardAssignment(job)}</div>
        <p
          className={
            "mt-1 text-sm " + (late ? "font-semibold text-red-800" : "text-muted-foreground")
          }
        >
          {job.due_date
            ? (late ? "Overskredet · " : "Frist ") +
              planningDateLabel(job.due_date) +
              (job.due_date.slice(0, 4) !== today.slice(0, 4) ? " " + job.due_date.slice(0, 4) : "")
            : "Ingen frist"}
        </p>
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-1.5 xl:col-span-1">
        <span className={"rounded-md px-2 py-1 text-sm font-medium " + color}>
          {dashboardLabels[status]}
        </span>
        {waiting && (
          <span className="rounded-md bg-amber-100 px-2 py-1 text-xs text-amber-900">
            {job.blocked ? "Blokeret" : "Afventer forudsætninger"}
          </span>
        )}
      </div>
      <Link
        id={"dashboard-open-" + job.action_id}
        to="/app/projects/$slug"
        params={{ slug }}
        search={search}
        aria-label={label + " · " + accessibleName}
        title={label}
        className={
          "col-start-2 row-start-1 grid size-11 place-items-center justify-self-end rounded-lg text-primary hover:bg-secondary xl:col-auto xl:row-auto" +
          focus
        }
      >
        <ChevronRight size={19} aria-hidden />
      </Link>
    </li>
  );
});

// The app shell can scroll inside body even while window.scrollY stays at zero.
function dashboardScroller(element: HTMLElement | null): HTMLElement | null {
  for (
    let parent = element?.parentElement;
    parent && parent !== document.documentElement;
    parent = parent.parentElement
  ) {
    if (
      parent.scrollHeight > parent.clientHeight &&
      /^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY)
    )
      return parent;
  }
  return null;
}

export function ManagerDashboard(scope: Scope) {
  return <Dashboard key={scope.actorId + ":" + scope.organizationId} {...scope} />;
}

function Dashboard({ actorId, organizationId }: Scope) {
  const root = useRef<HTMLElement>(null);
  const expansion = useRef<{ button: HTMLButtonElement; index: number } | null>(null);
  const [saved] = useState(() => readDashboardReturn(actorId, organizationId));
  const [returning, setReturning] = useState(saved);
  const [notice, setNotice] = useState("");
  const [filters, setFilters] = useState(() => saved?.filters ?? emptyManagerWorkOrderFilters());
  const [term, setTerm] = useState(saved?.term ?? "");
  const [order, setOrder] = useState<DashboardView["order"]>(saved?.order ?? "priority");
  const [limit, setLimit] = useState(saved?.limit ?? 8);
  const { status, search, projectId, assigneeId } = filters;
  const [filtersOpen, setFiltersOpen] = useState(() =>
    ["dashboard-project", "dashboard-assignee", "dashboard-search"].includes(
      saved?.anchor?.id ?? "",
    ),
  );
  const activeFilters = [projectId, assigneeId, search].filter(Boolean).length;
  const [today, setToday] = useState(() => currentPlanningDay());
  useEffect(() => {
    const timer = setInterval(() => setToday(currentPlanningDay()), 60000);
    return () => clearInterval(timer);
  }, []);
  const scope = { actorId, organizationId };
  const overview = useDashboardOrders(scope, { ...filters, status: "all" }, order);
  const page = overview.data?.pages[0];
  const count = page ? dashboardCount(page, status) : 0;
  // Never apply a local status filter to an incomplete selection.
  const remote = !!page?.nextCursor && status !== "all" && count > 0;
  const subset = useDashboardOrders(scope, filters, order, remote && !overview.isError);
  const source = remote ? subset : overview;
  const jobs = source.data?.pages.flatMap((p) => p.items) ?? [];
  const items = remote ? jobs : jobs.filter((job) => matchesDashboardFilter(job, status));
  const failed = overview.isError || source.isError;
  const error = (overview.error ?? source.error) as
    | (Error & { code?: string; statusCode?: number })
    | null;
  const denied =
    error?.code === "access" ||
    error?.statusCode === 403 ||
    error?.message === "Arbejdsopgaven er ikke tilgængelig.";
  const paused = overview.isPaused || source.isPaused;
  const busy = overview.isFetching || source.isFetching;
  const changed =
    error?.code === "conflict" ||
    error?.statusCode === 409 ||
    error?.message === MANAGER_SELECTION_CHANGED_MESSAGE ||
    new Set(jobs.map((job) => job.action_id)).size !== jobs.length ||
    (remote &&
      !!source.data &&
      (source.data.pages[0].totals.matchingJobs !== count ||
        source.data.pages[0].basisToken !== page?.basisToken));
  const safePage = failed || paused || changed ? undefined : page;
  // The server ranks the entire selection before paginating. Never reorder a page locally.
  const visible = items.slice(0, limit);
  const titles = new Set<string>();
  const repeated = new Set<string>();
  const titleKey = (job: ManagerWorkOrder) =>
    job.title.trim().replace(/\s+/g, " ").toLocaleLowerCase("da");
  for (const job of visible) {
    const key = titleKey(job);
    if (titles.has(key)) repeated.add(key);
    titles.add(key);
  }
  useLayoutEffect(() => {
    const pending = expansion.current;
    if (!pending) return;
    if (safePage && visible.length <= pending.index && count > pending.index) return;
    expansion.current = null;
    // At the end of the list the activating button disappears in the same commit.
    const removed = !pending.button.isConnected && document.activeElement === document.body;
    if (safePage && (removed || document.activeElement === pending.button)) {
      root.current?.querySelector<HTMLElement>('li[data-index="' + pending.index + '"] a')?.focus();
    }
  }, [safePage, visible.length, count]);
  const hasFilters = !!(
    search ||
    term ||
    projectId ||
    assigneeId ||
    status !== "all" ||
    order !== "priority"
  );

  const remember = useCallback(
    (element: Element | null) => {
      const target =
        element && root.current?.contains(element) && element.id.startsWith("dashboard-")
          ? element
          : null;
      saveDashboardReturn({
        actorId,
        organizationId,
        filters,
        order,
        term,
        limit,
        scroll: Math.max(0, dashboardScroller(root.current)?.scrollTop ?? window.scrollY),
        anchor: target
          ? {
              id: target.id,
              index: Number(target.closest("li")?.dataset.index ?? -1),
              top: target.getBoundingClientRect().top,
            }
          : null,
      });
    },
    [actorId, organizationId, filters, order, term, limit],
  );

  useEffect(() => {
    if (denied) {
      clearDashboardReturn();
      return;
    }
    if (returning) return;
    remember(null);
    const onPageHide = () => remember(document.activeElement);
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [denied, returning, remember]);

  const { hasNextPage, fetchNextPage, isPending } = source;
  const anchor = returning?.anchor;
  const selected = anchor && anchor.index >= 0 ? anchor.id.slice(-36) : null;
  const selectedIndex = selected ? items.findIndex((job) => job.action_id === selected) : -1;
  const selectedJob = selected ? page?.items.find((job) => job.action_id === selected) : null;
  const movedTo =
    selectedJob && !matchesDashboardFilter(selectedJob, status)
      ? dashboardLabels[selectedJob.task_status ?? "untracked"]
      : null;
  useEffect(() => {
    if (!safePage || busy || isPending) return;
    // On return, replay the cursor chain with a fresh token up to the old visible range.
    if (hasNextPage && items.length < Math.min(limit, count)) {
      void fetchNextPage({ cancelRefetch: false });
      return;
    }
    if (!returning) return;
    if (selectedIndex >= limit) {
      setLimit(selectedIndex + 1);
      if (anchor && selectedIndex !== anchor.index)
        setNotice("Jobbet har skiftet plads i udvalget.");
      return;
    }
    const { scroll } = returning;
    const target = anchor ? document.getElementById(anchor.id) : null;
    if (anchor && anchor.index >= 0 && !target) {
      setNotice(
        movedTo
          ? "Jobbet har nu status “" + movedTo + "” og vises ikke med det valgte filter."
          : visible.length < count
            ? "Jobbet er ikke længere blandt de viste job. Dit udvalg er bevaret."
            : "Jobbet er ikke længere i udvalget. Status, tildeling eller adgang kan være ændret. Dine filtre er bevaret.",
      );
    }
    const frame = requestAnimationFrame(() => {
      const nearest =
        anchor && anchor.index >= 0
          ? root.current?.querySelector<HTMLElement>(
              'li[data-index="' + Math.min(anchor.index, visible.length - 1) + '"] a',
            )
          : null;
      const focusTarget = anchor
        ? (target ?? nearest ?? document.getElementById("jobs-title"))
        : null;
      const scroller = dashboardScroller(root.current);
      if (focusTarget && anchor) {
        focusTarget.focus({ preventScroll: true });
        const rect = focusTarget.getBoundingClientRect();
        const top = Math.max(64, Math.min(anchor.top, window.innerHeight - rect.height - 16));
        if (rect.height && Math.abs(top - rect.top) > 1) {
          if (scroller) scroller.scrollTop += rect.top - top;
          else window.scrollBy(0, rect.top - top);
        }
      } else if (scroller) {
        scroller.scrollTop = scroll;
      } else if (scroll !== window.scrollY) {
        window.scrollTo(0, scroll);
      }
      setReturning(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    returning,
    anchor,
    movedTo,
    selectedIndex,
    safePage,
    busy,
    isPending,
    hasNextPage,
    fetchNextPage,
    items.length,
    limit,
    count,
    visible.length,
  ]);

  function changeFilters(next: Partial<ManagerWorkOrderFilters>) {
    expansion.current = null;
    setReturning(null);
    setNotice("");
    setFilters({ ...filters, ...next });
    setLimit(8);
  }
  function reset() {
    setTerm("");
    setOrder("priority");
    changeFilters(emptyManagerWorkOrderFilters());
  }
  function refresh() {
    void overview.refetch();
    if (remote) void subset.refetch();
  }
  function chooseStatus(value: DashboardFilter) {
    changeFilters({ status: value });
  }
  const date = new Intl.DateTimeFormat("da-DK", { dateStyle: "full", timeZone: "UTC" }).format(
    new Date(today + "T12:00Z"),
  );
  if (denied)
    return (
      <section
        aria-labelledby="dashboard-title"
        className="space-y-4 rounded-2xl border bg-card p-5"
      >
        <h1 id="dashboard-title" className="text-3xl font-semibold">
          I dag
        </h1>
        <p role="alert">
          {projectId
            ? "Du har ikke adgang til arbejdsoversigten for den valgte sag."
            : "Du har ikke adgang til projektlederens arbejdsoversigt i denne organisation."}
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/opgaver"
            className={
              "inline-flex min-h-11 items-center rounded-lg bg-primary px-4 font-medium text-primary-foreground" +
              focus
            }
          >
            Gå til mine opgaver
          </Link>
          {projectId && (
            <button type="button" className={control} onClick={reset}>
              Vis alle sager
            </button>
          )}
          <button type="button" className={control} disabled={busy} onClick={refresh}>
            Prøv igen
          </button>
        </div>
      </section>
    );
  return (
    <section
      ref={root}
      aria-labelledby="dashboard-title"
      className="min-w-0 space-y-4"
      onClickCapture={(event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
          return;
        const link = (event.target as Element).closest("a");
        if (link) remember(link);
      }}
      onPointerDownCapture={() => setReturning(null)}
      onKeyDownCapture={() => setReturning(null)}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-primary">
            {date}
          </p>
          <h1 id="dashboard-title" className="text-3xl font-semibold tracking-tight">
            I dag
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={control + " inline-flex items-center gap-1 px-2 sm:hidden"}
            aria-controls="job-filters"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={15} aria-hidden />
            Filtrér{activeFilters ? " (" + activeFilters + ")" : ""}
          </button>
          <button
            type="button"
            id="dashboard-refresh"
            className={control + " inline-flex items-center gap-2 disabled:opacity-70"}
            disabled={busy}
            onClick={refresh}
          >
            <RefreshCw size={15} aria-hidden className={busy ? "motion-safe:animate-spin" : ""} />
            <span className="max-sm:sr-only">Opdatér</span>
          </button>
          <Link
            id="dashboard-planning"
            aria-label="Åbn ugeplan"
            to="/app/work-orders"
            search={{ view: "planning" }}
            className={
              "inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90" +
              focus
            }
          >
            <CalendarDays size={17} aria-hidden />
            <span className="hidden sm:inline">Åbn ugeplan</span>
            <span className="sm:hidden">Ugeplan</span>
          </Link>
        </div>
      </header>
      <div id="job-filters" className={filtersOpen ? "space-y-3" : "hidden space-y-3 sm:block"}>
        <form
          role="search"
          aria-label="Find job"
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            changeFilters({ search: term.trim() });
          }}
        >
          {(
            [
              ["projectId", "project", "sag", "Alle sager", safePage?.projects],
              ["assigneeId", "assignee", "medarbejder", "Alle medarbejdere", safePage?.assignees],
            ] as const
          ).map(([field, id, label, all, options]) => (
            <select
              key={field}
              id={"dashboard-" + id}
              aria-label={"Vælg " + label}
              className={control + " w-full min-w-0 max-w-full sm:w-52"}
              value={filters[field] || ""}
              onChange={(event) => changeFilters({ [field]: event.target.value || null })}
            >
              <option value="">{all}</option>
              {filters[field] && !options?.some((o) => o.id === filters[field]) && (
                <option value={filters[field]}>
                  Valgt {label}
                  {safePage ? " · ikke tilgængelig" : ""}
                </option>
              )}
              {options?.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name.trim() && option.name !== option.id ? option.name : "Navn mangler"}
                </option>
              ))}
            </select>
          ))}
          <div className="relative min-w-44 flex-1">
            <Search
              size={16}
              aria-hidden
              className="absolute left-3 top-3.5 text-muted-foreground"
            />
            <input
              id="dashboard-search"
              type="search"
              aria-label="Søg i job, sager og steder"
              maxLength={200}
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              className={control + " w-full pl-9"}
              placeholder="Søg i job, sager og steder"
            />
          </div>
          <button className={control} type="submit">
            Søg
          </button>
          {hasFilters && (
            <button className={control + " flex items-center gap-1"} type="button" onClick={reset}>
              <X size={14} aria-hidden />
              Nulstil
            </button>
          )}
        </form>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Sag, medarbejder og søgning gælder hele oversigten. Status filtrerer kun listen.
        </p>
      </div>
      {activeFilters > 0 && safePage && (
        <div
          role="group"
          aria-label="Valgte filtre"
          className="flex flex-wrap items-center gap-x-3 rounded-lg bg-secondary px-3 py-2 text-sm"
        >
          <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {[
              projectId &&
                "Sag · " +
                  (safePage.projects
                    .find((p) => p.id === projectId && p.name !== p.id)
                    ?.name.trim() || "Navn mangler"),
              assigneeId &&
                "Medarbejder · " +
                  (safePage.assignees
                    .find((a) => a.id === assigneeId && a.name !== a.id)
                    ?.name.trim() || "Navn mangler"),
              search && "Resultater for “" + search + "”",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {!filtersOpen && (
            <button
              type="button"
              className={"min-h-11 font-medium text-primary underline sm:hidden" + focus}
              onClick={reset}
            >
              Ryd filtre
            </button>
          )}
        </div>
      )}
      {safePage && (
        <div
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
          role="group"
          aria-label="Filtrér job efter status"
        >
          {tiles.map(([id, Icon, tone]) => (
            <button
              type="button"
              id={"dashboard-tile-" + id}
              key={id}
              aria-pressed={status === id}
              onClick={() => chooseStatus(status === id ? "all" : id)}
              className={
                "flex min-w-0 flex-col items-start justify-between gap-1 rounded-2xl border bg-card px-4 py-3 text-left shadow-soft hover:border-primary aria-pressed:border-primary aria-pressed:bg-secondary aria-pressed:ring-1 aria-pressed:ring-primary" +
                focus
              }
            >
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <strong className="text-3xl font-semibold tabular-nums">
                  {dashboardCount(safePage, id).toLocaleString("da-DK")}
                </strong>
                <span className={"grid size-9 place-items-center rounded-xl " + tone}>
                  <Icon size={18} aria-hidden />
                </span>
              </span>
              <span className="text-sm font-medium">{dashboardLabels[id]}</span>
            </button>
          ))}
        </div>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section
          aria-labelledby="jobs-title"
          aria-busy={busy || (!!returning && !!safePage)}
          className="min-w-0 rounded-2xl border bg-card shadow-soft"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4 xl:px-5">
            <h2 id="jobs-title" tabIndex={-1} className={"text-lg font-semibold" + focus}>
              Arbejdsordrer{" "}
              {safePage && (
                <span className="ml-1 text-sm font-normal text-muted-foreground">({count})</span>
              )}
            </h2>
            <div className="flex flex-wrap gap-2 min-w-0">
              <select
                id="dashboard-status"
                aria-label="Jobstatus"
                value={status}
                onChange={(event) => chooseStatus(event.target.value as DashboardFilter)}
                className={control + " max-w-full"}
              >
                {(Object.keys(dashboardLabels) as DashboardFilter[]).map((id) => (
                  <option value={id} key={id}>
                    {dashboardLabels[id]}
                  </option>
                ))}
              </select>
              <select
                id="dashboard-order"
                className={control + " max-w-full"}
                aria-label="Rækkefølge"
                value={order}
                onChange={(event) => {
                  setOrder(event.target.value as DashboardView["order"]);
                  changeFilters({});
                }}
              >
                <option value="priority">Prioritet</option>
                <option value="deadline">Frist</option>
                <option value="title">Jobnavn</option>
              </select>
            </div>
          </div>
          <p
            id="dashboard-notice"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={
              notice && safePage
                ? "border-b bg-secondary px-5 py-3 text-sm text-foreground"
                : "sr-only"
            }
          >
            {safePage ? notice : ""}
          </p>
          {failed || paused || changed ? (
            <div role="alert" className="space-y-2 p-5 text-sm">
              <p>
                {paused
                  ? "Forbindelsen er afbrudt. Oversigten opdateres, når du er online."
                  : changed
                    ? "Joblisten har ændret sig. Hent den igen."
                    : "Arbejdsordrerne kunne ikke hentes. Antal er ukendt. Kontrollér din forbindelse."}
              </p>
              <button type="button" disabled={busy} className={control} onClick={refresh}>
                Prøv igen
              </button>
            </div>
          ) : !page || source.isPending ? (
            <p role="status" className="p-5">
              Henter arbejdsordrer…
            </p>
          ) : !count ? (
            <div role="status" className="space-y-3 p-6 text-sm">
              <p>
                {hasFilters
                  ? "Ingen job matcher dit valg."
                  : "Der er ingen arbejdsordrer at vise for dine sager."}
              </p>
              {hasFilters ? (
                <button className={control} type="button" onClick={reset}>
                  Vis alle job
                </button>
              ) : (
                <Link
                  id="dashboard-tasks"
                  to="/opgaver"
                  className={"font-semibold text-primary underline" + focus}
                >
                  Gå til mine opgaver
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,.8fr)_2rem] gap-3 border-b bg-muted/60 px-5 py-2.5 text-xs font-medium text-muted-foreground xl:grid">
                <span>Job og sag</span>
                <span>Udfører og frist</span>
                <span>Status</span>
              </div>
              <ul className="divide-y">
                {visible.map((job, index) => (
                  <JobRow
                    key={job.action_id}
                    job={job}
                    today={today}
                    index={index}
                    repeatedTitle={repeated.has(titleKey(job))}
                  />
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3 text-xs text-muted-foreground">
                <span role="status">
                  Viser {visible.length} af {count} job
                  {busy ? " · Henter job…" : ""}
                </span>
                {visible.length < count && (
                  <button
                    id="dashboard-more"
                    type="button"
                    className={control + " text-primary aria-disabled:opacity-70"}
                    aria-disabled={busy}
                    onBlur={() => {
                      expansion.current = null;
                    }}
                    onClick={(event) => {
                      if (busy) return;
                      const button = event.currentTarget;
                      if (event.detail === 0 && document.activeElement === button)
                        expansion.current = { button, index: visible.length };
                      setLimit(limit + 8);
                    }}
                  >
                    Vis flere job
                  </button>
                )}
              </div>
            </>
          )}
        </section>
        <aside className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-1">
          {safePage && <Distribution page={safePage} />}
          <nav
            aria-label="Genveje"
            className="self-start rounded-2xl border bg-card p-4 shadow-soft"
          >
            <h2 className="mb-2 px-1 font-semibold">Genveje</h2>
            {(
              [
                ["/app/work-orders", "customers", "Kunder og sager", Users],
                ["/app/work-orders", "map", "Job på kort", MapPinned],
                ["/app/projects", null, "Naturprojekter", FolderOpen],
                ["/app/reports", null, "Rapporter", FileText],
              ] as const
            ).map(([to, view, name, Icon]) => (
              <Link
                key={name}
                id={"dashboard-" + (view || to.split("/").at(-1))}
                to={to}
                search={
                  view === "map" && projectId ? { view, project: projectId } : view ? { view } : {}
                }
                className={
                  "flex min-h-11 items-center gap-2.5 rounded-lg px-1 text-sm hover:bg-secondary" +
                  focus
                }
              >
                <Icon size={16} className="text-primary" aria-hidden />
                {name}
                <ArrowUpRight size={14} aria-hidden className="ml-auto text-muted-foreground" />
              </Link>
            ))}
          </nav>
        </aside>
      </div>
    </section>
  );
}
