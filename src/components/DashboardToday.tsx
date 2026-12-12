import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { listManagerWorkOrders } from "@/lib/manager-work-orders.functions";
import { emptyManagerWorkOrderFilters, ManagerWorkOrderFiltersSchema } from "@/lib/manager-work-orders";
import { dashboardSelection, ordered } from "@/lib/dashboard-selection";
import { workOrderStatusDestination } from "@/lib/work-order-navigation";
import { workOrderStatusLabels } from "@/lib/work-order-lifecycle";
import { useAuth } from "@/lib/auth";

const button = "inline-flex min-h-11 items-center rounded-lg border px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2";
const field = "block min-h-11 w-full min-w-0 rounded-lg border bg-background p-2";
type Result = Awaited<ReturnType<typeof dashboardSelection>>;
type ReturnPoint = { key: string; filters: ReturnType<typeof emptyManagerWorkOrderFilters>;
  order: string; limit: number; top: number; action: string; focus: string };
// One in-memory return point only. Never cache job details, permissions, tokens or photos.
let last: ReturnPoint | undefined;

export function DashboardToday() {
  const { user, orgId, loading, authError } = useAuth();
  const scope = JSON.stringify([user?.id, orgId]);
  useEffect(() => {
    if (authError || last?.key !== scope) last = undefined;
  }, [scope, authError]);
  if (loading) return <p role="status">Kontrollerer adgang…</p>;
  if (authError || !user || !orgId) return <p role="alert">Adgang kunne ikke bekræftes.</p>;
  return <Today key={scope} scope={scope} actor={user.id} org={orgId} />;
}

function Today({ scope, actor, org }: { scope: string; actor: string; org: string }) {
  const load = useServerFn(listManagerWorkOrders);
  const restore = useRef(last?.key === scope ? last : undefined);
  const [filters, setFilters] = useState(restore.current?.filters ?? emptyManagerWorkOrderFilters());
  const [order, setOrder] = useState(restore.current?.order ?? "Prioritet");
  const [limit, setLimit] = useState(restore.current?.limit ?? 50);
  const [version, retry] = useState(0);
  const [data, setData] = useState<Result>();
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  function change(next: typeof filters) {
    restore.current = last = undefined;
    setNotice(""); setError(""); setData(undefined); setLimit(50); setFilters(next);
  }
  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await dashboardSelection(load, {
          organizationId: org, expectedActorId: actor, filters: ManagerWorkOrderFiltersSchema.parse(filters)
        }, request.signal);
        if (!request.signal.aborted) setData(result);
      } catch (e) {
        if (request.signal.aborted) return;
        const denied = typeof e === "object" && e !== null && (
          ("code" in e && e.code === "access") || ("statusCode" in e && e.statusCode === 403)
          || ("message" in e && e.message === "Arbejdsopgaven er ikke tilgængelig."));
        if (denied) restore.current = last = undefined;
        setError(denied ? "Ingen adgang til udvalget." : e instanceof RangeError ?
          "Afgræns udvalget til højst 1.000 job." : "Kunne ikke hente hele udvalget. Antal ukendt.");
      }
    }, 250);
    return () => { clearTimeout(timer); request.abort(); };
  }, [filters, org, actor, version, load]);

  useEffect(() => {
    const point = restore.current;
    if (!data || !point) return;
    const frame = requestAnimationFrame(() => {
      const row = data.jobs.find(j => j.action_id === point.action);
      const target = document.getElementById(point.focus);
      if ((point.action && !row) || !target) {
        setNotice(row ? "Jobbet har skiftet plads i udvalget." :
          "Jobbet er ikke længere i udvalget. Status, tildeling eller adgang kan være ændret. Filtrene er bevaret.");
      }
      window.scrollTo(0,point.top);
      const el = target ?? document.getElementById("today-notice");
      el?.focus({preventScroll:true});
      const box = el?.getBoundingClientRect();
      if (box && (box.top < 0 || box.bottom > innerHeight)) el?.scrollIntoView({block:"center"});
      restore.current = last = undefined;
    });
    return () => cancelAnimationFrame(frame);
  }, [data]);
  const rows = ordered(data?.jobs ?? [], order);
  const first = rows.find(row => row.task_status === "submitted");
  const project = filters.projectId
    ? data?.projects.find(p => p.id === filters.projectId)?.id
    : first?.project_id ?? rows[0]?.project_id;
  function rememberNav(focus: string) {
    last = {key:scope, filters, order, limit, top:window.scrollY, action:"", focus};
  }
  function open(job: Result["jobs"][number], prefix: string) {
    const dest = workOrderStatusDestination(job.task_status);
    const id = prefix + job.action_id;
    return <Link id={id} className={button} to="/app/projects/$slug" params={{slug:job.project_id}}
      search={{tab:"handlinger",task:job.action_id,work:dest?.view ?? "plan"}}
      onClick={() => { last = {key:scope, filters, order, limit, top:window.scrollY, action:job.action_id, focus:id}; }}>
      {dest?.label ?? "Åbn job"}
    </Link>;
  }
  return <section aria-labelledby="today-header" className="space-y-4 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]">
    <nav aria-label="Arbejdsdag" className="flex flex-wrap gap-2">
      <a className={button} href="#today-header">I dag</a>
      <Link className={button} to="/app/work-orders" search={{view:"customers"}} id="today-cases" onClick={() => rememberNav("today-cases")}>Sager</Link>
      <Link className={button} to="/app/work-orders" search={{view:"planning"}} id="today-week" onClick={() => rememberNav("today-week")}>Ugeplan</Link>
      {project && data ? <>
        <Link className={button} to="/app/projects/$slug" params={{slug:project}} search={{tab:"medier"}} id="today-map" onClick={() => rememberNav("today-map")}>Kort og fotos</Link>
        <Link className={button} to="/app/projects/$slug" params={{slug:project}} search={{tab:"rapporter"}} id="today-reports" onClick={() => rememberNav("today-reports")}>Rapporter</Link>
      </> : <>
        <Link className={button} to="/app/work-orders" search={{view:"map"}} id="today-map" onClick={() => rememberNav("today-map")}>Kort og fotos</Link>
        <Link className={button} to="/app/reports" id="today-reports" onClick={() => rememberNav("today-reports")}>Rapporter</Link>
      </>}
      <Link className={button} to="/opgaver" id="today-field" onClick={() => rememberNav("today-field")}>Mine opgaver</Link>
      <a className={button} href="#dashboard-workflow">Funktionsoversigt</a>
    </nav>
    {project && data && <p className="text-sm">Kort og rapporter · {data.projects.find(p => p.id === project)?.name}</p>}
    <h1 id="today-header" className="text-2xl font-semibold">I dag</h1>
    <div id="today-notice" role="status" tabIndex={-1}>{notice}</div>
    {first && <div className="rounded-xl bg-muted p-4">
      <p>{first.project_name} · Til gennemgang</p><h2 className="my-2 text-lg font-semibold">{first.title}</h2>
      {open(first,"lead-")}
    </div>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {(["projectId","assigneeId"] as const).map(key => {
        const options = (key === "projectId" ? data?.projects : data?.assignees) ?? [];
        return <label key={key}>{key === "projectId" ? "Sag" : "Medarbejder"}
          <select className={field} value={filters[key] ?? ""} onChange={e => change({...filters,[key]:e.target.value || null})}>
            <option value="">Alle</option>
            {filters[key] && !options.some(o => o.id === filters[key]) && <option value={filters[key] ?? ""}>Valgt filter</option>}
            {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></label>;
      })}
      <label>Status<select className={field} value={filters.status} onChange={e => change({...filters,status:e.target.value as typeof filters.status})}>
        <option value="all">Alle</option>
        {Object.entries(workOrderStatusLabels).map(([v,label]) => <option key={v} value={v}>{label}</option>)}
      </select></label>
      <label>Søg<input className={field} maxLength={200} value={filters.search} onChange={e => change({...filters,search:e.target.value})}/></label>
      <label>Rækkefølge<select className={field} value={order} onChange={e => setOrder(e.target.value)}>
        <option>Prioritet</option><option>Frist</option><option>Jobnavn</option>
      </select></label>
    </div>
    <button className={button} onClick={() => change(emptyManagerWorkOrderFilters())}>Ryd filtre</button>
    {error ? <div role="alert">{error} <button className={button} onClick={() => {setError(""); retry(v=>v+1);}}>Prøv igen</button></div>
      : !data ? <p role="status">Henter job…</p> : <p role="status">{rows.length} job · {data.review.length} til gennemgang
        {!rows.length && (filters.search || filters.projectId || filters.assigneeId || filters.status !== "all") ? " · Ingen job matcher filtrene." : ""}</p>}
    {rows.slice(0,limit).map(j => <article key={j.action_id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      <div><p>{j.project_name} · {j.task_status ? workOrderStatusLabels[j.task_status] : "Ukendt status"}</p>
      <strong>{j.title}</strong><p>Frist {j.due_date ?? "ukendt"}</p></div>{open(j,"row-")}
    </article>)}
    {limit < rows.length && <button className={button} onClick={()=>setLimit(n=>n+50)}>Vis 50 flere</button>}
  </section>;
}
