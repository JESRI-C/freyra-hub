// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagerWorkOrder, ManagerWorkOrderPage } from "@/lib/manager-work-orders";
import { emptyManagerWorkOrderFilters } from "@/lib/manager-work-orders";
import {
  clearDashboardReturn,
  readDashboardProject,
  readDashboardReturn,
  saveDashboardReturn,
} from "@/lib/dashboard-return";
import {
  dashboardAssignment,
  dashboardDestination,
  dashboardDistribution,
  matchesDashboardFilter,
  orderDashboardJobs,
  overdue,
} from "@/lib/dashboard-orders";
const load = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/manager-work-orders.functions", () => ({ listManagerWorkOrders: load }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    search,
    to,
    ...props
  }: {
    children: React.ReactNode;
    params?: unknown;
    search?: unknown;
    to: string;
  }) => (
    <a
      href={to}
      data-params={JSON.stringify(params)}
      data-search={JSON.stringify(search)}
      {...props}
    >
      {children}
    </a>
  ),
}));
import { ManagerDashboard } from "../ManagerDashboard";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const make = (
  n: number,
  task_status: ManagerWorkOrder["task_status"] = "assigned",
): ManagerWorkOrder => ({
  action_id: id(n),
  organization_id: id(2),
  project_id: id(3),
  project_name: "Testengen",
  title: "Job " + n,
  legacy_status: null,
  task_status,
  initialized: true,
  blocked: false,
  waiting_for_prerequisites: false,
  plan_version_id: id(9),
  planned_start: null,
  planned_end: null,
  due_date: null,
  site_id: null,
  site_name: null,
  location_note: null,
  plan_responsible_id: null,
  plan_responsible_name: null,
  assignment_id: id(8),
  assignment_mode: "person",
  candidate_user_ids: [id(6)],
  candidate_names: ["Person A"],
  claimed_by: null,
  claimed_by_name: null,
  assignment_is_current: true,
  map_locations: [],
  map_unavailable_reason: "no_location",
  map_unavailable_locations: 0,
});
const token = "a".repeat(64);
function pages(jobs: ManagerWorkOrder[], offset = 0): ManagerWorkOrderPage {
  const items = jobs.slice(offset, offset + 50);
  const n = (status: ManagerWorkOrder["task_status"]) =>
    jobs.filter((j) => j.task_status === status).length;
  return {
    items,
    projects: [{ id: id(3), name: "Testengen" }],
    assignees: [{ id: id(6), name: "Person A" }],
    selectionToken: token,
    nextCursor: jobs.length > offset + 50 ? items.at(-1)!.action_id : null,
    totals: { matchingJobs: jobs.length, mappedJobs: 0, unmappedJobs: jobs.length, positions: 0 },
    laneTotals: {
      open: n("assigned"),
      started: 0,
      submitted: n("submitted"),
      approved: n("approved"),
      correction: 0,
      performed: 0,
      cancelled: 0,
      untracked: 0,
      waiting: 0,
    },
    statusTotals: [...new Set(jobs.map((j) => j.task_status))].map((s) => ({
      status: s ?? "untracked",
      count: n(s),
    })),
    waitingJobs: jobs.filter((j) => j.blocked || j.waiting_for_prerequisites).length,
  };
}
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, cache: QueryClient;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 12));
  });
}
async function render(actor = 1, org = 2) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <ManagerDashboard key={actor + ":" + org} actorId={id(actor)} organizationId={id(org)} />
      </QueryClientProvider>,
    ),
  );
  await flush();
}
async function click(name: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(name));
  expect(button, name).toBeTruthy();
  await act(async () => button!.click());
  await flush();
  for (let n = 0; n < 20 && host.querySelector('[aria-busy="true"]'); n++) await flush();
}
async function select(field: string, value: string) {
  const control = host.querySelector<HTMLSelectElement>("#dashboard-" + field)!;
  await act(async () => {
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
}
async function leaveVia(selector: string) {
  const link = host.querySelector<HTMLAnchorElement>(selector)!;
  link.addEventListener("click", (event) => event.preventDefault(), { once: true });
  await act(async () => {
    link.focus();
    link.click();
  });
  await act(async () => root.render(null));
  cache.clear();
}
async function returnToDashboard() {
  await render();
  for (let n = 0; n < 20 && host.querySelector('[aria-busy="true"]'); n++) await flush();
  expect(host.querySelector('[aria-busy="true"]')).toBeNull();
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient();
  clearDashboardReturn();
  load.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.restoreAllMocks();
  clearDashboardReturn();
});

describe("Dashboard for projektlederen", () => {
  it("adskiller ens jobtitler og genveje for skærmlæsere", async () => {
    const jobs = Array.from({ length: 8 }, (_, index) => ({ ...make(index + 1), title: "Tilsyn" }));
    load.mockResolvedValue(pages(jobs));
    await render();
    const labels = Array.from(
      host.querySelectorAll("li a"),
      (a) => a.getAttribute("aria-label") ?? a.textContent,
    );
    expect(new Set(labels).size).toBe(16);
    expect(
      labels.every((label) => label?.includes("Tilsyn") && label.includes(jobs[0].project_name)),
    ).toBe(true);
  });
  it("giver ingen flyttebesked når det returnerede job bliver i det åbne udvalg", async () => {
    load.mockResolvedValue(pages([make(1, "submitted"), make(2)]));
    await render();
    await leaveVia("#dashboard-job-" + id(1));
    load.mockResolvedValue(pages([make(2), make(1, "returned")]));
    await returnToDashboard();
    expect(document.activeElement?.textContent).toBe("Job 1");
    expect(host.querySelector("#dashboard-notice")?.textContent).toBe("");
  });

  it("sorterer en aflevering før restancer uden at ændre kilden og bruger sagens og jobbets id", () => {
    const jobs = [
      { ...make(10), due_date: "2026-12-11" },
      make(11, "submitted"),
      make(12, "approved"),
    ];
    expect(orderDashboardJobs(jobs, "2026-12-12").map((j) => j.title)).toEqual([
      "Job 11",
      "Job 10",
      "Job 12",
    ]);
    expect(jobs[0].title).toBe("Job 10");
    expect(dashboardDestination(jobs[1])).toMatchObject({
      slug: id(3),
      search: { tab: "handlinger", work: "submission", task: id(11) },
    });
    expect(dashboardDestination(make(1, "returned")).search.work).toBe("submission");
    expect(dashboardDestination(make(1, null)).search.work).toBe("plan");
  });
  it("tager højde for ufærdige og afsluttede opgaver samt datogrænsen", () => {
    const job = { ...make(10), due_date: "2026-12-12" };
    expect(overdue(job, "2026-12-12")).toBe(false);
    expect(overdue(job, "2026-12-13")).toBe(true);
    for (const task_status of ["approved", "cancelled", "submitted", "performed"] as const)
      expect(overdue({ ...job, task_status }, "2026-12-13")).toBe(false);
    expect(overdue(make(11), "2026-12-13")).toBe(false);
    expect(dashboardAssignment({ ...job, candidate_names: [id(6)] })).toBe("Navn mangler");
    expect(dashboardAssignment({ ...job, assignment_is_current: false })).toBe("Forny tildeling");
  });
  it("tæller en blokeret opgave i begge filtre og kun én gang i figuren", () => {
    const blocked = { ...make(1, "submitted"), blocked: true };
    expect(matchesDashboardFilter(blocked, "submitted")).toBe(true);
    expect(matchesDashboardFilter(blocked, "waiting")).toBe(true);
    const p = pages([blocked, make(2)]);
    p.laneTotals.submitted = 0;
    p.laneTotals.waiting = 1;
    expect(dashboardDistribution(p).reduce((sum, r) => sum + r.count, 0)).toBe(2);
  });
  it("åbner den rigtige aflevering fra oversigten og filtrerer en komplet side lokalt", async () => {
    load.mockResolvedValue(pages([make(10), make(11, "submitted")]));
    await render();
    expect(load.mock.calls[0][0].data).toMatchObject({
      organizationId: id(2),
      expectedActorId: id(1),
      order: "priority",
      pageSize: 50,
    });
    await click("Til gennemgang");
    expect(load).toHaveBeenCalledTimes(1);
    const first = host.querySelector("li a")!;
    expect(first.textContent).toBe("Job 11");
    expect(JSON.parse(first.getAttribute("data-search")!)).toEqual({
      tab: "handlinger",
      work: "submission",
      task: id(11),
    });
    expect(host.textContent).not.toContain("Job 10");
    await click("Godkendt");
    expect(host.textContent).toContain("Ingen job matcher");
    await click("Vis alle job");
    expect(host.querySelectorAll("li")).toHaveLength(2);
  });
  it("finder en aflevering, der ikke ligger på første side", async () => {
    const jobs = [...Array.from({ length: 50 }, (_, i) => make(i + 20)), make(80, "submitted")];
    load.mockResolvedValueOnce(pages(jobs)).mockResolvedValueOnce(pages([jobs[50]]));
    await render();
    expect(host.textContent).not.toContain("Job 80");
    await click("Til gennemgang");
    expect(load.mock.calls[1][0].data.filters.status).toBe("submitted");
    expect(host.textContent).toContain("Job 80");
    expect(host.textContent).toContain("Viser 1 af 1 job");
  });
  it("bruger serverens markør og udvalgsnøgle og viser efterfølgende job kun én gang", async () => {
    const jobs = Array.from({ length: 54 }, (_, i) => make(100 + i));
    load.mockResolvedValueOnce(pages(jobs)).mockResolvedValueOnce(pages(jobs, 50));
    await render();
    // The sixth expansion crosses the page boundary: 8 + 6 × 8 = 56.
    for (let i = 0; i < 5; i++) await click("Vis flere job");
    expect(host.querySelectorAll("li")).toHaveLength(48);
    host.querySelector<HTMLButtonElement>("#dashboard-more")!.focus();
    await click("Vis flere job");
    expect(document.activeElement).toBe(host.querySelector('li[data-index="48"] a'));
    expect(load.mock.calls[1][0].data).toMatchObject({ cursor: id(149), selectionToken: token });
    expect(host.querySelectorAll("li")).toHaveLength(54);
    expect(
      new Set([...host.querySelectorAll("li a:first-child")].map((a) => a.textContent)).size,
    ).toBe(54);
  });
  it.each([9, 17])("flytter tastaturfokus til job 9 ved udvidelse af %i job", async (length) => {
    load.mockResolvedValue(pages(Array.from({ length }, (_, i) => make(i + 1))));
    await render();
    host.querySelector<HTMLButtonElement>("#dashboard-more")!.focus();
    await click("Vis flere job");
    expect(document.activeElement?.textContent).toBe("Job 9");
    expect(!!host.querySelector("#dashboard-more")).toBe(length > 16);
  });
  it.each([false, true])(
    "respekterer om brugeren flyttede fokus under indlæsning (%s)",
    async (move) => {
      const jobs = Array.from({ length: 51 }, (_, i) => make(i + 1));
      saveDashboardReturn({
        actorId: id(1),
        organizationId: id(2),
        filters: emptyManagerWorkOrderFilters(),
        order: "priority",
        term: "",
        limit: 50,
        anchor: null,
        scroll: 0,
      });
      let finish!: (page: ManagerWorkOrderPage) => void;
      load.mockResolvedValueOnce(pages(jobs)).mockImplementationOnce(
        () =>
          new Promise<ManagerWorkOrderPage>((resolve) => {
            finish = resolve;
          }),
      );
      await returnToDashboard();
      const button = host.querySelector<HTMLButtonElement>("#dashboard-more")!;
      button.focus();
      await act(async () => button.click());
      await flush();
      expect(button.getAttribute("aria-disabled")).toBe("true");
      const search = host.querySelector<HTMLInputElement>("#dashboard-search")!;
      if (move) search.focus();
      await act(async () => finish(pages(jobs, 50)));
      await flush();
      expect(document.activeElement).toBe(
        move ? search : host.querySelector('li[data-index="50"] a'),
      );
      expect(host.querySelector("#dashboard-more")).toBeNull();
    },
  );
  it("viser hele sags- og medarbejdernavnet i de valgte filtre på alle skærmstørrelser", async () => {
    const project = "Prøvepark Nord · Nordvestlige stisystem og den gamle jernbanebro";
    const person = "Alexandra Christiansen Frederiksen-Jørgensen";
    load.mockResolvedValue({
      ...pages([make(1)]),
      projects: [{ id: id(3), name: project }],
      assignees: [{ id: id(6), name: person }],
    });
    await render();
    await select("project", id(3));
    await select("assignee", id(6));
    for (const expanded of [false, true]) {
      if (expanded) await click("Filtrér");
      const summary = host.querySelector('[aria-label="Valgte filtre"]')!;
      expect(summary.textContent).toContain(project);
      expect(summary.textContent).toContain(person);
      expect(summary.className).not.toContain("hidden");
    }
    await click("Nulstil");
    expect(host.querySelector('[aria-label="Valgte filtre"]')).toBeNull();
  });
  it("kan prøve igen efter fejl ved første indlæsning eller afvist adgang", async () => {
    load
      .mockRejectedValueOnce(Error("private"))
      .mockRejectedValueOnce({ statusCode: 403 })
      .mockResolvedValueOnce(pages([make(3)]));
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("ukendt");
    await click("Prøv igen");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("ikke adgang");
    await click("Prøv igen");
    expect(host.querySelector("li a")?.textContent).toBe("Job 3");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
  it("skjuler gamle data ved fejlet opdatering og viser dem ikke efter kontoskift", async () => {
    load
      .mockResolvedValueOnce(pages([make(10)]))
      .mockRejectedValueOnce(Error("private"))
      .mockResolvedValueOnce(pages([make(11)]))
      .mockResolvedValueOnce(pages([]));
    await render();
    await click("Opdatér");
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    expect(host.textContent).not.toContain("private");
    expect(host.textContent).not.toContain("Job 10");
    await click("Prøv igen");
    expect(host.textContent).toContain("Job 11");
    await render(7, 8);
    expect(host.textContent).not.toContain("Job 11");
    expect(load.mock.calls.at(-1)![0].data).toMatchObject({
      expectedActorId: id(7),
      organizationId: id(8),
    });
  });

  it("sender sag, medarbejder og sortering til serveren og fastholder dens rækkefølge", async () => {
    load.mockResolvedValue(pages([make(2), make(10, "submitted")]));
    await render();
    await select("project", id(3));
    await select("assignee", id(6));
    await select("order", "title");
    expect(load.mock.calls.at(-1)![0].data).toMatchObject({
      order: "title",
      filters: { projectId: id(3), assigneeId: id(6) },
    });
    expect(host.querySelector("li a")?.textContent).toBe("Job 2");
    expect(readDashboardProject(id(1), id(2))).toBe(id(3));
    const mapSearch = () =>
      JSON.parse(host.querySelector("#dashboard-map")!.getAttribute("data-search")!);
    expect(mapSearch()).toEqual({ view: "map", project: id(3) });
    expect(readDashboardProject(id(1), id(9))).toBeNull();
    await click("Nulstil");
    expect(readDashboardProject(id(1), id(2))).toBeNull();
    expect(mapSearch()).toEqual({ view: "map" });
    expect(load.mock.calls.at(-1)![0].data).toMatchObject({
      order: "priority",
      filters: { projectId: null, assigneeId: null },
    });
  });

  it(
    "genhenter tre sider og fokuserer præcis samme genvej ved job 130",
    { timeout: 15000 },
    async () => {
      const jobs = Array.from({ length: 150 }, (_, i) => make(i + 1));
      load.mockImplementation(({ data }) =>
        Promise.resolve(
          pages(jobs, data.cursor ? jobs.findIndex((j) => j.action_id === data.cursor) + 1 : 0),
        ),
      );
      await render();
      await select("assignee", id(6));
      await select("order", "deadline");
      for (let i = 0; i < 16; i++) await click("Vis flere job");
      const selector = "#dashboard-open-" + id(130);
      await leaveVia(selector);
      const stored = sessionStorage.getItem("gofreyra-dashboard/v1")!;
      expect(stored).not.toContain("Person A");
      expect(stored).not.toContain("Job 130");
      expect(stored).not.toContain(token);
      load.mockClear();
      await returnToDashboard();
      expect(load.mock.calls.map(([{ data }]) => data.cursor)).toEqual([null, id(50), id(100)]);
      expect(load.mock.calls[0][0].data).toMatchObject({
        order: "deadline",
        filters: { assigneeId: id(6) },
      });
      expect(host.querySelectorAll("li")).toHaveLength(136);
      expect(document.activeElement).toBe(host.querySelector(selector));
    },
  );

  it("forklarer en ændret status og giver fokus til næste match eller den tomme liste", async () => {
    load.mockResolvedValue(pages([make(1, "submitted"), make(2, "submitted")]));
    await render();
    await click("Til gennemgang");
    await leaveVia("#dashboard-job-" + id(1));
    load.mockResolvedValue(pages([make(1, "approved"), make(2, "submitted")]));
    await returnToDashboard();
    expect(host.textContent).toContain("nu status “Godkendt”");
    expect(document.activeElement?.textContent).toBe("Job 2");
    await leaveVia("#dashboard-job-" + id(2));
    load.mockResolvedValue(pages([make(1, "approved"), make(2, "returned")]));
    await returnToDashboard();
    expect(host.textContent).toContain("nu status “Returneret”");
    expect(
      host.querySelector('[role="status"][aria-live="polite"][aria-atomic="true"]')?.textContent,
    ).toContain("vises ikke med det valgte filter");
    expect(host.textContent).toContain("Ingen job matcher");
    expect(document.activeElement?.id).toBe("jobs-title");
  });

  it.each(["planning", "map"])(
    "genskaber kontekst via %s og ved genindlæsning",
    async (destination) => {
      load.mockResolvedValue(pages([make(1, "submitted")]));
      await render();
      await select("project", id(3));
      const selector = "#dashboard-" + destination;
      await leaveVia(selector);
      await returnToDashboard();
      expect(document.activeElement).toBe(host.querySelector(selector));
      expect((host.querySelector("#dashboard-project") as HTMLSelectElement).value).toBe(id(3));
      host.querySelector<HTMLElement>("li a")!.focus();
      window.dispatchEvent(new Event("pagehide"));
      await act(async () => root.render(null));
      cache.clear();
      await returnToDashboard();
      expect(document.activeElement?.textContent).toBe("Job 1");
    },
  );

  it("viser mine opgaver ved afvist adgang og sletter returpunktet", async () => {
    load.mockResolvedValueOnce(pages([make(1)])).mockRejectedValueOnce({ statusCode: 403 });
    await render();
    await leaveVia("li a");
    await returnToDashboard();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("ikke adgang");
    expect(host.querySelector('a[href="/opgaver"]')).toBeTruthy();
    expect(host.textContent).not.toContain("Job 1");
    expect(readDashboardReturn(id(1), id(2))).toBeNull();
  });

  it("kan rydde et afvist sagsvalg uden at forlade oversigten", async () => {
    load.mockResolvedValue(pages([make(1)]));
    await render();
    load.mockRejectedValueOnce({ statusCode: 403 });
    await select("project", id(3));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("den valgte sag");
    expect(host.textContent).not.toContain("Job 1");
    await click("Vis alle sager");
    expect((host.querySelector("#dashboard-project") as HTMLSelectElement).value).toBe("");
    expect(host.querySelector("li a")?.textContent).toBe("Job 1");
  });

  it("afviser forskellige udvalgsnøgler i status og oversigt selv ved samme antal", async () => {
    const jobs = [make(1, "submitted"), ...Array.from({ length: 50 }, (_, i) => make(i + 2))];
    load
      .mockResolvedValueOnce({ ...pages(jobs), basisToken: "a".repeat(64) })
      .mockResolvedValueOnce({ ...pages([jobs[0]]), basisToken: "b".repeat(64) });
    await render();
    await click("Til gennemgang");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("ændret");
    expect(host.querySelector("li")).toBeNull();
    expect(host.querySelector('[aria-label="Fordeling af job"]')).toBeNull();
    load
      .mockResolvedValueOnce({ ...pages(jobs), basisToken: "c".repeat(64) })
      .mockResolvedValueOnce({ ...pages([jobs[0]]), basisToken: "c".repeat(64) });
    await click("Prøv igen");
    expect(host.querySelector("li a")?.textContent).toBe("Job 1");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("afviser et gentaget job fra en tidligere side", async () => {
    const jobs = Array.from({ length: 51 }, (_, i) => make(i + 1));
    load
      .mockResolvedValueOnce(pages(jobs))
      .mockResolvedValueOnce({ ...pages(jobs, 50), items: [jobs[0]] });
    await render();
    for (let i = 0; i < 6; i++) await click("Vis flere job");
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("ændret");
    expect(host.querySelector("li")).toBeNull();
  });

  it("tåler utilgængeligt eller skadet sessionslager og nulstiller filtre ved kontoskift", async () => {
    sessionStorage.setItem("gofreyra-dashboard/v1", "{invalid");
    load.mockResolvedValue(pages([make(1)]));
    await render();
    await select("project", id(3));
    expect(readDashboardReturn(id(7), id(2))).toBeNull();
    await render(7);
    expect(load.mock.calls.at(-1)![0].data.filters.projectId).toBeNull();
    await render();
    expect(load.mock.calls.at(-1)![0].data.filters.projectId).toBeNull();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error("blocked");
    });
    await render(7);
    expect(host.querySelector("li a")?.textContent).toBe("Job 1");
  });
});
