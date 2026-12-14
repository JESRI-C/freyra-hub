// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptyManagerWorkOrderFilters,
  MANAGER_SELECTION_CHANGED_MESSAGE,
  type ManagerWorkOrder,
} from "@/lib/manager-work-orders";
import { read, write, utils } from "xlsx";
import { createWorkOrderWorkbook } from "@/lib/manager-work-order-workbook";
import { WorkOrderRequestError } from "@/lib/work-order-access";

const m = vi.hoisted(() => ({
  load: vi.fn(),
  download: vi.fn(),
  exportAudit: vi.fn().mockResolvedValue(undefined),
  downloadPrint: vi.fn(),
  downloadWorkbook: vi.fn(),
  actor: "00000000-0000-4000-8000-000000000001" as string | null,
  org: "00000000-0000-4000-8000-000000000002" as string | null,
  loading: false,
  authError: null as string | null,
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: m.actor ? { id: m.actor } : null,
    orgId: m.org,
    loading: m.loading,
    authError: m.authError,
  }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/manager-work-orders.functions", () => ({ listManagerWorkOrders: m.load }));
vi.mock("@/services/export-service", async (original) => ({
  ...(await original<typeof import("@/services/export-service")>()),
  downloadCsv: m.download,
  downloadFile: m.downloadPrint,
  recordProjectExportRequests: m.exportAudit,
}));
vi.mock("@/lib/manager-work-order-workbook", async (original) => ({
  ...(await original<typeof import("@/lib/manager-work-order-workbook")>()),
  downloadWorkOrderWorkbook: m.downloadWorkbook,
}));
vi.mock("../WorkOrderObservationDraftDialog", () => ({
  WorkOrderObservationDraftDialog: () => null,
}));
vi.mock("../ManagerWorkOrderMapCanvas", () => ({
  default: ({
    features,
    onSelect,
  }: {
    features: Array<{ key: string; actionId: string; projectId: string; title: string }>;
    onSelect: (actionId: string, projectId: string) => void;
  }) => (
    <div aria-label="Synthetic map">
      {features.map((feature) => (
        <button
          key={feature.key}
          data-map-task={feature.actionId}
          onClick={() => onSelect(feature.actionId, feature.projectId)}
        >
          Markering: {feature.title}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: {
    to: string;
    params?: unknown;
    search?: unknown;
    children: React.ReactNode;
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
import { ManagerWorkOrders } from "../ManagerWorkOrders";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const task: ManagerWorkOrder = {
  action_id: id(10),
  organization_id: id(2),
  project_id: id(3),
  project_name: "Bykær",
  title: "Pleje langs åen",
  legacy_status: null,
  task_status: "assigned",
  initialized: true,
  blocked: false,
  waiting_for_prerequisites: false,
  plan_version_id: id(11),
  planned_start: "2026-11-04",
  planned_end: "2026-11-06",
  due_date: "2026-11-07",
  site_id: id(12),
  site_name: "Engen",
  location_note: "Ved broen",
  plan_responsible_id: id(13),
  plan_responsible_name: "Pia Projektleder",
  assignment_id: id(14),
  assignment_mode: "person",
  candidate_user_ids: [id(15)],
  candidate_names: ["Frederik Felt"],
  claimed_by: null,
  claimed_by_name: null,
  assignment_is_current: true,
  map_locations: [
    {
      id: "site:main",
      source: "plan_site",
      source_id: id(12),
      source_version_id: null,
      name: "Engen",
      coordinate_source: "site_point",
      sequence: 0,
      archived: false,
      geometry: { type: "Point", coordinates: [9, 55] },
    },
  ],
  map_unavailable_reason: null,
  map_unavailable_locations: 0,
};
const projects = [
  { id: id(3), name: "Bykær" },
  { id: id(4), name: "Mosen uden opgaver" },
];
const assignees = [
  { id: id(15), name: "Frederik Felt" },
  { id: id(16), name: "Frida Felt" },
];
const token = "a".repeat(64);
const page = (
  items: ManagerWorkOrder[],
  nextCursor: string | null = null,
  allItems?: ManagerWorkOrder[],
) => {
  const all = allItems ?? items;
  const unseen = nextCursor && !allItems ? 1 : 0;
  const laneTotals = {
    open: 0,
    started: 0,
    performed: 0,
    submitted: 0,
    approved: 0,
    waiting: 0,
    correction: 0,
    cancelled: 0,
    untracked: unseen,
  };
  for (const item of all) {
    const lane =
      item.task_status === "cancelled"
        ? "cancelled"
        : item.blocked || item.waiting_for_prerequisites
          ? "waiting"
          : item.task_status === null
            ? "untracked"
            : item.task_status === "returned" || item.task_status === "reopened"
              ? "correction"
              : ["started", "performed", "submitted", "approved"].includes(item.task_status)
                ? (item.task_status as "started" | "performed" | "submitted" | "approved")
                : "open";
    laneTotals[lane]++;
  }
  const mapped = all.filter((item) => item.map_locations.length > 0).length;
  return {
    items,
    projects,
    assignees,
    nextCursor,
    selectionToken: token,
    laneTotals,
    totals: {
      matchingJobs: all.length + unseen,
      mappedJobs: mapped,
      unmappedJobs: all.length - mapped + unseen,
      positions: all.reduce((count, item) => count + item.map_locations.length, 0),
    },
    statusTotals: [],
    waitingJobs: laneTotals.waiting,
  };
};
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, cache: QueryClient;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}
async function render(props: React.ComponentProps<typeof ManagerWorkOrders> = {}) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <ManagerWorkOrders {...props} />
      </QueryClientProvider>,
    ),
  );
  await flush();
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === text,
  );
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
  await flush();
}
function field(label: string) {
  const element = [...host.querySelectorAll("label")]
    .find((node) => node.firstChild?.textContent?.trim() === label)
    ?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select");
  expect(element, label).toBeTruthy();
  return element!;
}
async function change(label: string, value: string) {
  const element = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(element, value);
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}
async function submit() {
  await act(async () =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await flush();
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  m.exportAudit.mockReset().mockResolvedValue(undefined);
  sessionStorage.clear();
  m.actor = id(1);
  m.org = id(2);
  m.loading = false;
  m.authError = null;
  m.load.mockResolvedValue(page([task]));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
});

describe("manager work orders across projects", () => {
  it("starts with a bounded Kanban and keeps lifecycle, assignment and plan responsibility distinct", async () => {
    m.load.mockResolvedValue(
      page(
        [
          task,
          { ...task, action_id: id(20), task_status: "started", title: "I felten" },
          { ...task, action_id: id(21), task_status: "performed", title: "Udført pleje" },
          { ...task, action_id: id(22), task_status: "submitted", title: "Til faglig gennemgang" },
          { ...task, action_id: id(23), task_status: "approved", title: "Accepteret arbejde" },
          { ...task, action_id: id(24), task_status: "returned", title: "Mangler foto" },
          { ...task, action_id: id(25), task_status: "reopened", title: "Rettelse er åbnet" },
          {
            ...task,
            action_id: id(26),
            task_status: null,
            initialized: false,
            legacy_status: "Afsluttet i tidligere system",
            title: "Ældre opgave",
            plan_version_id: null,
            assignment_id: null,
            assignment_mode: "unassigned",
            candidate_user_ids: [],
            candidate_names: [],
            assignment_is_current: false,
          },
          { ...task, action_id: id(27), title: "Venter på adgang", blocked: true },
        ],
        id(27),
      ),
    );
    await render();
    expect(host.querySelector('[aria-label="Arbejdsordretavle"]')).not.toBeNull();
    expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Kanban");
    expect(host.querySelector('section[aria-label="Afleveret"]')?.textContent).toContain(
      "Til faglig gennemgang",
    );
    expect(host.querySelector('section[aria-label="Godkendt"]')?.textContent).toContain(
      "Accepteret arbejde",
    );
    const correction = host.querySelector('section[aria-label="Til rettelse"]')!;
    expect(correction.textContent).toContain("Returneret");
    expect(correction.textContent).toContain("Genåbnet");
    expect(host.querySelector('section[aria-label="Uden jobstatus"]')?.textContent).toContain(
      "Tidligere status: Afsluttet i tidligere system",
    );
    expect(host.querySelector('section[aria-label="Afventer"]')?.textContent).toContain("Blokeret");
    expect(host.textContent).toContain("9 af 10 arbejdsordrer indlæst");
    expect(host.textContent).toContain("Der er flere resultater");
    const card = host.querySelector('article[aria-label="Pleje langs åen"]')!;
    expect(card.textContent).toContain("Tildelt: Frederik Felt");
    expect(card.textContent).toContain("Ansvarlig i planen: Pia Projektleder");
    expect(card.textContent).toContain("4. nov. 2026");
    expect(card.textContent).toContain("Frist: 7. nov. 2026");
    expect(card.textContent).toContain("Engen");
    expect(host.querySelector('section[aria-label="Aflyste"]')).toBeNull();
    expect(host.querySelector('a[href="/app/projects"]')?.textContent).toContain(
      "Opret i et projekt",
    );
  });

  it("opens the same project task in its plan or submission and keeps list and board in parity", async () => {
    m.load.mockResolvedValue(page([{ ...task, task_status: "submitted" }]));
    await render();
    const plan = host.querySelector('a[aria-label="Åbn arbejdsgrundlag for Pleje langs åen"]')!;
    const review = host.querySelector('a[aria-label="Åbn aflevering for Pleje langs åen"]')!;
    expect(JSON.parse(plan.getAttribute("data-params")!)).toEqual({ slug: task.project_id });
    expect(JSON.parse(plan.getAttribute("data-search")!)).toEqual({
      tab: "handlinger",
      task: task.action_id,
      work: "plan",
    });
    expect(JSON.parse(review.getAttribute("data-search")!)).toEqual({
      tab: "handlinger",
      task: task.action_id,
      work: "submission",
    });
    await click("Liste");
    expect(host.querySelector('[aria-label="Arbejdsordretavle"]')).toBeNull();
    expect(host.querySelectorAll('[aria-label="Arbejdsordreliste"] article')).toHaveLength(1);
    expect(host.textContent).toContain("Åbn afleveringen");
    expect(m.load).toHaveBeenCalledTimes(1);
  });

  it("keeps canonical status colors separate from the waiting lane and block badges", async () => {
    const examples = [
      ["started", "Påbegyndt", "bg-blue-100"],
      ["performed", "Udført", "bg-teal-100"],
      ["submitted", "Afleveret", "bg-violet-100"],
      ["approved", "Godkendt", "bg-green-100"],
      ["assigned", "Tildelt", "bg-muted"],
      [null, "Jobstatus mangler", "bg-muted"],
    ] as const;
    m.load.mockResolvedValue(
      page(
        examples.map(([status, label], index) => ({
          ...task,
          action_id: id(index + 30),
          task_status: status,
          title: label,
          blocked: true,
          ...(status === null ? { legacy_status: "Tidligere afsluttet" } : {}),
        })),
      ),
    );
    await render();
    const waiting = host.querySelector('section[aria-label="Afventer"]')!;
    expect(waiting.querySelector("h2")?.classList.contains("bg-amber-100")).toBe(true);
    for (const [, label, color] of examples) {
      const card = waiting.querySelector(`article[aria-label="${label}"]`)!;
      const badge = card.querySelector("span")!;
      expect(badge.textContent).toBe(label);
      expect(badge.classList.contains(color)).toBe(true);
      const block = [...card.querySelectorAll("p")].find(
        (paragraph) => paragraph.textContent === "Blokeret",
      )!;
      expect(block.classList.contains("bg-amber-100")).toBe(true);
    }
    const missing = waiting.querySelector('article[aria-label="Jobstatus mangler"]')!;
    expect(missing.textContent).toContain("Tidligere status: Tidligere afsluttet");
    await click("Liste");
    expect(
      host
        .querySelector('article[aria-label="Afleveret"] span')
        ?.classList.contains("bg-violet-100"),
    ).toBe(true);
    expect(m.load).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["performed", "submission", "Kontrollér afleveringen"],
    ["submitted", "submission", "Åbn afleveringen"],
    ["returned", "submission", "Se mangler"],
    ["reopened", "submission", "Se mangler"],
    ["approved", "submission", "Se afleveringen"],
    ["cancelled", "plan", "Se arbejdsgrundlaget"],
    ["assigned", "plan", "Arbejdsgrundlag"],
    [null, "plan", "Arbejdsgrundlag"],
  ] as const)(
    "opens %s from its title and primary link in the existing %s view",
    async (status, work, label) => {
      m.load.mockResolvedValue(page([{ ...task, task_status: status }]));
      await render();
      const checkCard = (card: Element) => {
        const title = card.querySelector("h3 a")!;
        const primary = card.querySelector("a[aria-label]")!;
        for (const link of [title, primary]) {
          expect(JSON.parse(link.getAttribute("data-params")!)).toEqual({ slug: task.project_id });
          expect(JSON.parse(link.getAttribute("data-search")!)).toEqual({
            tab: "handlinger",
            task: task.action_id,
            work,
          });
        }
        expect(primary.textContent?.trim()).toBe(label);
        expect(
          [...card.querySelectorAll("button")].every(
            (item) => item.textContent?.trim() === "Hent printkort",
          ),
        ).toBe(true);
        if (work === "submission") {
          const plan = card.querySelector(
            'a[aria-label="Åbn arbejdsgrundlag for Pleje langs åen"]',
          )!;
          expect(JSON.parse(plan.getAttribute("data-search")!).work).toBe("plan");
        }
      };
      checkCard(host.querySelector("article")!);
      await click("Liste");
      checkCard(host.querySelector("article")!);
      if (status === "performed") {
        await click("Kort");
        await click("Markering: Pleje langs åen");
        checkCard(host.querySelector('[aria-label="Valgt arbejdsordre"] article')!);
        expect(host.textContent).not.toContain("Godkendt aflevering");
      }
      expect(m.load).toHaveBeenCalledTimes(1);
    },
  );

  it("applies all server filters together, retains full catalogs, and resets pagination", async () => {
    m.load.mockResolvedValue(page([task], task.action_id));
    await render();
    expect(field("Projekt").querySelector(`option[value="${id(4)}"]`)?.textContent).toBe(
      "Mosen uden opgaver",
    );
    await change("Find arbejdsordre", "  slåning  ");
    await change("Projekt", id(4));
    await change("Jobstatus", "waiting");
    await change("Tildeling", "unassigned");
    await change("Udfører", id(16));
    await change("Frist fra", "2026-11-01");
    await change("Frist til", "2026-11-30");
    expect(m.load).toHaveBeenCalledTimes(1);
    m.load.mockResolvedValue(page([]));
    await submit();
    expect(m.load).toHaveBeenLastCalledWith({
      data: {
        expectedActorId: id(1),
        organizationId: id(2),
        cursor: null,
        pageSize: 30,
        selectionToken: null,
        filters: {
          projectId: id(4),
          status: "waiting",
          assignment: "unassigned",
          assigneeId: id(16),
          search: "slåning",
          dueFrom: "2026-11-01",
          dueThrough: "2026-11-30",
        },
      },
    });
    expect(host.textContent).toContain("Ingen arbejdsordrer i dette udvalg");
    expect(field("Projekt").querySelectorAll("option")).toHaveLength(3);
    await click("Nulstil filtre");
    expect(field("Find arbejdsordre").value).toBe("");
    expect(field("Projekt").value).toBe("");
  });

  it("exports the complete authorized selection and keeps text cells literal", async () => {
    const second = {
      ...task,
      action_id: id(30),
      project_id: projects[1].id,
      project_name: projects[1].name,
      title: "  =1+1",
      location_note: "Nordkant\rSydkant",
      site_name: null,
    };
    m.load.mockResolvedValue(page([task], task.action_id, [task, second]));
    await render();
    m.load
      .mockResolvedValueOnce(page([task], task.action_id, [task, second]))
      .mockResolvedValueOnce(page([second], null, [task, second]));
    await click("Eksportér udvalg (CSV)");
    expect(m.load).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        cursor: task.action_id,
        selectionToken: token,
        expectedActorId: id(1),
        organizationId: id(2),
      }),
    });
    expect(m.download).toHaveBeenCalledOnce();
    expect(m.exportAudit).toHaveBeenCalledWith(
      [task.project_id, second.project_id],
      "freyra-arbejdsordrer.csv",
      "csv",
      expect.any(AbortSignal),
    );
    const [csv, filename] = m.download.mock.calls[0];
    expect(filename).toBe("freyra-arbejdsordrer.csv");
    expect(csv).toContain(task.title);
    expect(csv).toContain("'  =1+1");
    expect(csv).toContain('"Nordkant\nSydkant"');
    expect(host.textContent).toContain("2 arbejdsordrer blev eksporteret");
  });

  it.each(["CSV", "Excel"])(
    "keeps the file private when the %s export audit is denied",
    async (format) => {
      m.exportAudit.mockRejectedValue(new Error("Denied"));
      await render();
      await click(`Eksportér udvalg (${format})`);
      expect(m.download).not.toHaveBeenCalled();
      expect(m.downloadWorkbook).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Hele udvalget kunne ikke eksporteres");
    },
  );
  it("downloads a printable QR job card linked to the exact protected work order", async () => {
    m.load.mockResolvedValue(page([{ ...task, title: "<img src=x onerror=alert(1)>" }]));
    await render();
    await click("Liste");
    await click("Hent printkort");
    expect(m.downloadPrint).toHaveBeenCalledOnce();
    const [html, filename, mime] = m.downloadPrint.mock.calls[0];
    expect(filename).toBe("freyra-jobkort.html");
    expect(mime).toContain("text/html");
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("h1")?.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(doc.querySelector("[onerror]")).toBeNull();
    expect(doc.images).toHaveLength(1);
    expect(doc.images[0].src).toMatch(/^data:image\/svg\+xml/);
    const link = new URL(doc.links[0].href);
    expect(link.origin).toBe(window.location.origin);
    expect(link.pathname).toBe("/login");
    const mobile = new URL(link.searchParams.get("next")!, link.origin);
    expect(mobile.pathname).toBe("/opgaver");
    expect(mobile.searchParams.get("job")).toBe(task.action_id);
    expect(mobile.searchParams.get("mode")).toBe("finish");
    const manager = new URL(doc.links[1].href);
    const workOrder = new URL(manager.searchParams.get("next")!, manager.origin);
    expect(workOrder.pathname).toBe("/app/projects/" + task.project_id);
    expect(Object.fromEntries(workOrder.searchParams)).toEqual({
      tab: "handlinger",
      task: task.action_id,
      work: "plan",
    });
  });

  it("uses the chosen columns in a real Excel workbook and preserves literal cell data", async () => {
    m.load.mockResolvedValue(page([{ ...task, title: "=1+1" }]));
    await render();
    const project = [...host.querySelectorAll("fieldset label")]
      .find((label) => label.textContent?.trim() === "Projekt")
      ?.querySelector("input");
    expect(project).toBeTruthy();
    await act(async () => project!.click());
    await click("Eksportér udvalg (Excel)");
    expect(m.downloadWorkbook).toHaveBeenCalledOnce();
    const [columns, rows] = m.downloadWorkbook.mock.calls[0];
    expect(columns).not.toContain("Projekt");
    const bytes = write(createWorkOrderWorkbook(columns, rows), {
      type: "array",
      bookType: "xlsx",
    });
    const saved = read(bytes, { type: "array" }).Sheets.Arbejdsordrer;
    expect(utils.sheet_to_json(saved, { header: 1 })[0]).toEqual(columns);
    expect(saved.A2).toMatchObject({ t: "s", v: "=1+1" });
    expect(saved.A2.f).toBeUndefined();
  });

  it("does not download a partial export if the authorized selection changes", async () => {
    const second = { ...task, action_id: id(30) };
    m.load.mockResolvedValue(page([task], task.action_id, [task, second]));
    await render();
    m.load
      .mockResolvedValueOnce(page([task], task.action_id, [task, second]))
      .mockResolvedValueOnce({
        ...page([second], null, [task, second]),
        selectionToken: "b".repeat(64),
      });
    await click("Eksportér udvalg (CSV)");
    expect(m.download).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Hele udvalget kunne ikke eksporteres");
  });

  it("lader aldrig en gammel kortvisning overstyre en valgt sag, heller ikke ved direkte skift", async () => {
    sessionStorage.setItem(
      `freyra-manager-work-orders/v1:${m.actor}:${m.org}`,
      JSON.stringify({
        view: "map",
        mapOrigin: id(3),
        filters: { ...emptyManagerWorkOrderFilters(), projectId: id(4), search: "Engen" },
        selection: { actionId: task.action_id, projectId: id(4) },
      }),
    );
    await render({ view: "map", initialMapProjectId: id(3) });
    expect(m.load.mock.calls[0][0].data.filters).toEqual({
      ...emptyManagerWorkOrderFilters(),
      projectId: id(3),
    });
    expect(field("Projekt").value).toBe(id(3));
    m.load.mockResolvedValue(page([]));
    await render({ view: "map", initialMapProjectId: id(4) });
    expect(m.load.mock.calls.at(-1)![0].data.filters.projectId).toBe(id(4));
    expect(field("Projekt").value).toBe(id(4));
    expect(host.querySelector('[aria-label="Valgt arbejdsordre"]')).toBeNull();
    await render({ view: "map", initialMapProjectId: null });
    expect(m.load.mock.calls.at(-1)![0].data.filters.projectId).toBeNull();
    expect(field("Projekt").value).toBe("");
  });

  it("viser samme sag i jobkort, projektkort og fotoatlas og skifter først ved anvendt filter", async () => {
    const onViewChange = vi.fn();
    await render({ view: "map", initialMapProjectId: id(3), onViewChange });
    expect(m.load.mock.calls[0][0].data.filters.projectId).toBe(id(3));
    const links = () =>
      Array.from(host.querySelectorAll('nav[aria-label="Kort og fotos i en sag"] a'));
    const targets = () =>
      links().map((a) => [
        JSON.parse(a.getAttribute("data-params") || "null")?.slug,
        JSON.parse(a.getAttribute("data-search")!),
      ]);
    expect(targets()).toEqual([
      [id(3), { tab: "livekort" }],
      [id(3), { tab: "medier" }],
    ]);
    await change("Projekt", id(4));
    expect(targets()[0][0]).toBe(id(3));
    expect(onViewChange).not.toHaveBeenCalled();
    m.load.mockResolvedValue(page([]));
    await submit();
    expect(onViewChange).toHaveBeenLastCalledWith("map", id(4));
    expect(targets()).toEqual([
      [id(4), { tab: "livekort" }],
      [id(4), { tab: "medier" }],
    ]);
    await act(async () => root.render(<div />));
    await render({ view: "map", initialMapProjectId: id(4), onViewChange });
    expect(field("Projekt").value).toBe(id(4));
    expect(targets()[0][0]).toBe(id(4));
    await click("Nulstil filtre");
    expect(onViewChange).toHaveBeenLastCalledWith("map", null);
    expect(targets()).toEqual([
      [undefined, { tool: "tab:livekort" }],
      [undefined, { tool: "tab:medier" }],
    ]);
  });

  it("opens the calendar of the applied project even when it has no matching jobs", async () => {
    await render();
    const link = () => host.querySelector('a[aria-label="Åbn kalender for Mosen uden opgaver"]');
    expect(link()).toBeNull();
    await change("Projekt", id(4));
    expect(link()).toBeNull();
    m.load.mockResolvedValue(page([]));
    await submit();
    expect(link()?.getAttribute("data-params")).toBe(JSON.stringify({ slug: id(4) }));
    expect(link()?.getAttribute("data-search")).toBe(
      JSON.stringify({ tab: "handlinger", taskList: "calendar" }),
    );
    await click("Nulstil filtre");
    expect(link()).toBeNull();
  });

  it("applies the current week and clears just the deadline without dropping the project", async () => {
    vi.setSystemTime(new Date(2027, 0, 1, 12));
    try {
      await render();
      await change("Projekt", id(4));
      await submit();
      await click("Frist i denne uge");
      expect(m.load).toHaveBeenLastCalledWith({
        data: expect.objectContaining({
          cursor: null,
          filters: expect.objectContaining({
            projectId: id(4),
            dueFrom: "2026-12-28",
            dueThrough: "2027-01-03",
          }),
        }),
      });
      expect(host.textContent).toContain("Valgt frist: 2026-12-28");
      await click("Fjern fristfilter");
      expect(field("Projekt").value).toBe(id(4));
      expect(field("Frist fra").value).toBe("");
      expect(field("Frist til").value).toBe("");
      expect(host.textContent).not.toContain("Valgt frist:");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a reversed date interval before making a request", async () => {
    await render();
    await change("Frist fra", "2026-11-30");
    await change("Frist til", "2026-11-01");
    await submit();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Frist til må ikke ligge før frist fra",
    );
    expect(m.load).toHaveBeenCalledTimes(1);
  });

  it("appends cursor pages without implying that loaded counts are totals", async () => {
    const next = {
      ...task,
      action_id: id(20),
      title: "Andet projekt",
      project_id: id(4),
      project_name: "Mosen",
    };
    m.load
      .mockResolvedValueOnce(page([task], task.action_id, [task, next]))
      .mockResolvedValueOnce(page([next]));
    await render();
    await click("Hent flere arbejdsordrer");
    expect(m.load.mock.calls[1][0].data.cursor).toBe(task.action_id);
    expect(m.load.mock.calls[1][0].data.selectionToken).toBe(token);
    expect(host.querySelectorAll("article")).toHaveLength(2);
    expect(host.textContent).toContain("2 af 2 arbejdsordrer indlæst");
    expect(host.textContent).not.toContain("Der er flere resultater");
    expect(host.querySelector('section[aria-label="Åbne"] h2')?.textContent).toContain(
      "2 i udvalget · 2 indlæst",
    );
    await click("Liste");
    expect(host.querySelectorAll("article")).toHaveLength(2);
  });

  it("keeps loaded cards available if a later page fails and retries that page", async () => {
    m.load
      .mockResolvedValueOnce(page([task], task.action_id))
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValueOnce(page([{ ...task, action_id: id(20), title: "Ny opgave" }]));
    await render();
    await click("Hent flere arbejdsordrer");
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click("Prøv igen");
    expect(m.load.mock.calls[2][0].data.cursor).toBe(task.action_id);
    expect(host.querySelectorAll("article")).toHaveLength(2);
  });

  it("does not present stale assignments as current and identifies claimed pools", async () => {
    m.load.mockResolvedValue(
      page([
        { ...task, assignment_is_current: false },
        {
          ...task,
          action_id: id(20),
          title: "Overtaget pulje",
          assignment_mode: "pool",
          claimed_by: id(15),
          claimed_by_name: "Frederik Felt",
        },
      ]),
    );
    await render();
    expect(host.querySelector('article[aria-label="Pleje langs åen"]')?.textContent).toContain(
      "Tildeling skal fornyes",
    );
    expect(host.querySelector('article[aria-label="Pleje langs åen"]')?.textContent).not.toContain(
      "Tildelt: Frederik Felt",
    );
    expect(host.querySelector('article[aria-label="Overtaget pulje"]')?.textContent).toContain(
      "Overtaget af Frederik Felt",
    );
  });

  it("uses human name fallbacks for unreadable candidate, responsible and claimant profiles without changing assignment meaning", async () => {
    m.load.mockResolvedValue({
      ...page([
        {
          ...task,
          assignment_mode: "group",
          candidate_user_ids: [id(15), id(16), id(17)],
          candidate_names: [id(15), " ", "Frida Felt"],
          plan_responsible_name: id(13),
        },
        {
          ...task,
          action_id: id(20),
          title: "Overtaget uden profilnavn",
          assignment_mode: "pool",
          claimed_by: id(15),
          claimed_by_name: null,
          plan_responsible_name: id(99),
        },
      ]),
      assignees: [{ id: id(15), name: id(15) }],
    });
    await render();
    const assigned = host.querySelector('article[aria-label="Pleje langs åen"]')!;
    expect(assigned.textContent).toContain(
      "Gruppe: Navn ikke tilgængeligt, Navn ikke tilgængeligt, Frida Felt",
    );
    expect(assigned.textContent).toContain("Ansvarlig i planen: Navn ikke tilgængeligt");
    const claimed = host.querySelector('article[aria-label="Overtaget uden profilnavn"]')!;
    expect(claimed.textContent).toContain("Overtaget af Navn ikke tilgængeligt");
    expect(claimed.textContent).not.toContain("afventer overtagelse");
    expect(host.textContent).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
    expect(field("Udfører").querySelector(`option[value="${id(15)}"]`)?.textContent).toBe(
      "Navn ikke tilgængeligt",
    );
    expect(m.load).toHaveBeenCalledTimes(1);
  });

  it("clears previously loaded organization data when the selected organization changes", async () => {
    await render();
    expect(host.textContent).toContain("Pleje langs åen");
    m.org = id(30);
    m.load.mockResolvedValue(page([]));
    await render();
    expect(m.load).toHaveBeenLastCalledWith({
      data: {
        expectedActorId: id(1),
        organizationId: id(30),
        filters: emptyManagerWorkOrderFilters(),
        cursor: null,
        pageSize: 30,
        selectionToken: null,
      },
    });
    expect(host.textContent).not.toContain("Pleje langs åen");
  });

  it("restores validated filters and presentation after returning from a task without storing task data", async () => {
    await render();
    await change("Projekt", id(3));
    await change("Jobstatus", "submitted");
    await submit();
    await click("Liste");
    await act(async () => root.render(<div />));
    await render();
    expect(field("Projekt").value).toBe(id(3));
    expect(field("Jobstatus").value).toBe("submitted");
    expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Liste");
    const stored = JSON.parse(
      sessionStorage.getItem(`freyra-manager-work-orders/v1:${id(1)}:${id(2)}`)!,
    );
    expect(stored).toEqual({
      filters: { ...emptyManagerWorkOrderFilters(), projectId: id(3), status: "submitted" },
      view: "list",
      selection: null,
      planningDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(JSON.stringify(stored)).not.toContain("Frederik");
    m.org = id(30);
    await render();
    expect(field("Projekt").value).toBe("");
    expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Kanban");
  });

  it("ignores invalid stored filters instead of forwarding them to the service", async () => {
    sessionStorage.setItem(
      `freyra-manager-work-orders/v1:${id(1)}:${id(2)}`,
      JSON.stringify({
        filters: { ...emptyManagerWorkOrderFilters(), status: "invented" },
        view: "list",
      }),
    );
    await render();
    expect(m.load.mock.calls[0][0].data.filters).toEqual(emptyManagerWorkOrderFilters());
    expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Kanban");
  });

  it("uses the same jobs in all three views, counts multi-position jobs once, and opens a marker's exact task", async () => {
    const multi = {
      ...task,
      task_status: "submitted" as const,
      map_unavailable_locations: 2,
      map_locations: [
        ...task.map_locations,
        {
          ...task.map_locations[0],
          id: "visit:one",
          source: "plan_visit_stop" as const,
          sequence: 1,
          name: "Andet stop",
          coordinate_source: "site_stored_centroid" as const,
        },
      ],
    };
    const unknown = {
      ...task,
      action_id: id(20),
      title: "Opgave uden sted",
      map_locations: [],
      map_unavailable_reason: "no_location" as const,
    };
    m.load.mockResolvedValue(page([multi, unknown]));
    await render();
    await click("Kort");
    expect(host.textContent).toContain(
      "1 arbejdsordrer på kort · 1 uden kortposition · 2 kortobjekter",
    );
    expect(host.querySelectorAll("[data-map-task]")).toHaveLength(2);
    expect(
      host.querySelector('[aria-label="Arbejdsordrer uden kortposition"]')?.textContent,
    ).toContain("Opgave uden sted");
    await click("Markering: Pleje langs åen");
    const selected = host.querySelector('[aria-label="Valgt arbejdsordre"]')!;
    expect(selected.textContent).toContain(
      "2 tilknyttede lokaliteter mangler en brugbar kortposition",
    );
    const directions = selected.querySelector(
      'a[aria-label="Få vejvisning til Engen i Google Maps"]',
    );
    expect(directions).toBeTruthy();
    const destination = new URL(directions!.getAttribute("href")!);
    expect(destination.searchParams.get("destination")).toBe("55,9");
    expect(destination.searchParams.get("origin")).toBeNull();
    expect(
      selected.querySelector('a[aria-label="Få vejvisning til Andet stop i Google Maps"]'),
    ).toBeNull();
    const link = selected.querySelector('a[aria-label="Åbn aflevering for Pleje langs åen"]')!;
    expect(JSON.parse(link.getAttribute("data-search")!)).toEqual({
      tab: "handlinger",
      task: task.action_id,
      work: "submission",
    });
    await act(async () => root.render(<div />));
    await render();
    expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("Kort");
    expect(host.querySelector('[aria-label="Valgt arbejdsordre"]')?.textContent).toContain(
      task.title,
    );
    await click("Liste");
    expect(host.querySelectorAll('[aria-label="Arbejdsordreliste"] article')).toHaveLength(2);
    const saved = JSON.parse(
      sessionStorage.getItem(`freyra-manager-work-orders/v1:${id(1)}:${id(2)}`)!,
    );
    expect(saved.selection).toEqual({ actionId: task.action_id, projectId: task.project_id });
    expect(JSON.stringify(saved)).not.toContain("coordinates");
    expect(m.load).toHaveBeenCalledTimes(2);
  });

  it("shows filtered server totals and top pagination even when the first page has no map positions", async () => {
    const unknown = {
      ...task,
      map_locations: [],
      map_unavailable_reason: "coordinates_missing_or_invalid" as const,
    };
    const known = { ...task, action_id: id(20) };
    m.load.mockResolvedValue(page([unknown], task.action_id, [unknown, known]));
    await render();
    await click("Kort");
    expect(host.textContent).toContain("1 af 2 arbejdsordrer indlæst");
    expect(host.textContent).toContain("Hele udvalget: 1 opgaver med kortposition · 1 uden");
    expect(host.textContent).toContain(
      "Ingen af de indlæste arbejdsordrer har en brugbar kortposition",
    );
    const pagination = [...host.querySelectorAll("button")].filter(
      (button) => button.textContent === "Hent flere arbejdsordrer",
    );
    expect(pagination).toHaveLength(2);
    expect(
      pagination[0].compareDocumentPosition(
        host.querySelector('[aria-label="Kortvisning af arbejdsordrer"]')!,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([new WorkOrderRequestError("conflict"), new Error(MANAGER_SELECTION_CHANGED_MESSAGE)])(
    "restarts the same filtered selection after a continuation conflict and never appends stale jobs (%s)",
    async (failure) => {
      const replacement = { ...task, action_id: id(30), title: "Ny arbejdsordre" };
      m.load
        .mockResolvedValueOnce(page([task], task.action_id))
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(page([replacement]));
      await render();
      await click("Kort");
      await click("Markering: Pleje langs åen");
      await click("Hent flere arbejdsordrer");
      await flush();
      expect(m.load).toHaveBeenCalledTimes(3);
      expect(m.load.mock.calls[1][0].data).toMatchObject({
        cursor: task.action_id,
        selectionToken: token,
      });
      expect(m.load.mock.calls[2][0].data).toEqual({
        ...m.load.mock.calls[0][0].data,
        cursor: null,
        selectionToken: null,
      });
      expect(host.textContent).toContain("Udvalget ændrede sig");
      expect(host.querySelector('[aria-label="Valgt arbejdsordre"]')).toBeNull();
      expect(host.textContent).toContain(
        "Den tidligere valgte arbejdsordre er ikke i de indlæste resultater",
      );
      expect(host.textContent).not.toContain("Pleje langs åen");
      expect(host.textContent).toContain("Ny arbejdsordre");
    },
  );

  it("hides prior rows, geometry and catalogs after access is revoked during pagination", async () => {
    m.load
      .mockResolvedValueOnce(page([task], task.action_id))
      .mockRejectedValueOnce(new WorkOrderRequestError("access"));
    await render();
    await click("Kort");
    await click("Markering: Pleje langs åen");
    await click("Hent flere arbejdsordrer");
    expect(host.querySelector('[aria-label="Kortvisning af arbejdsordrer"]')).toBeNull();
    expect(host.querySelectorAll("article")).toHaveLength(0);
    expect(host.querySelectorAll("[data-map-task]")).toHaveLength(0);
    expect(host.querySelector('[role="alert"] a')?.getAttribute("href")).toBe("/opgaver");
    expect(field("Projekt").querySelectorAll("option")).toHaveLength(1);
    expect(field("Udfører").querySelectorAll("option")).toHaveLength(1);
    expect(host.textContent).not.toContain("Hele udvalget:");
    const saved = JSON.parse(
      sessionStorage.getItem(`freyra-manager-work-orders/v1:${id(1)}:${id(2)}`)!,
    );
    expect(saved.selection).toBeNull();
  });

  it("plans by the actual period across projects and keeps deadline-only jobs in the undated queue", async () => {
    const unplanned = {
      ...task,
      action_id: id(31),
      project_id: id(4),
      project_name: "Mosen uden opgaver",
      title: "Kun en frist",
      planned_start: null,
      planned_end: null,
      due_date: "2026-11-04",
    };
    m.load.mockResolvedValue(page([task, unplanned]));
    await render();
    await click("Ugeplan");
    await change("Dato i ugen", "2026-11-04");
    await flush();
    const day = host.querySelector('[aria-label="Plan for 2026-11-04"]')!;
    expect(day.textContent).toContain("Pleje langs åen");
    expect(day.textContent).not.toContain("Kun en frist");
    expect(
      host.querySelector('[aria-label="Opgaver uden fuld planperiode"]')!.textContent,
    ).toContain("Kun en frist");
    expect(host.textContent).toContain("1 forskellige opgaver");
    expect(m.load).toHaveBeenCalledTimes(1);
    expect(m.load.mock.calls[0][0].data.filters).toEqual(emptyManagerWorkOrderFilters());
    const saved = JSON.parse(
      sessionStorage.getItem(`freyra-manager-work-orders/v1:${id(1)}:${id(2)}`)!,
    );
    expect(saved.planningDay).toBe("2026-11-04");
    expect(saved.view).toBe("planning");
  });

  it("hides the planning view and its task context after access is revoked", async () => {
    m.load
      .mockResolvedValueOnce(page([task]))
      .mockRejectedValueOnce(new WorkOrderRequestError("access"));
    await render();
    await click("Ugeplan");
    await change("Dato i ugen", "2026-11-04");
    await flush();
    expect(host.querySelector('[aria-label="Ugeplan på tværs af sager"]')).not.toBeNull();
    await click("Opdater");
    expect(host.querySelector('[aria-label="Ugeplan på tværs af sager"]')).toBeNull();
    expect(host.textContent).not.toContain("Pleje langs åen");
    expect(field("Projekt").querySelectorAll("option")).toHaveLength(1);
  });

  it("does not load work orders until authentication and organization selection are available", async () => {
    m.loading = true;
    await render();
    expect(host.textContent).toContain("Kontrollerer din adgang");
    expect(m.load).not.toHaveBeenCalled();
    m.loading = false;
    m.actor = null;
    await render();
    expect(host.querySelector('a[href="/login"]')).not.toBeNull();
    expect(m.load).not.toHaveBeenCalled();
    m.actor = id(1);
    m.org = null;
    await render();
    expect(host.querySelector('a[href="/select"]')).not.toBeNull();
    expect(m.load).not.toHaveBeenCalled();
  });
});
