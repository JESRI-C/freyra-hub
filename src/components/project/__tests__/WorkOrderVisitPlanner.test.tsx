// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ check: vi.fn(), save: vi.fn(), saved: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/work-order-visit.functions", () => ({
  checkWorkOrderVisit: m.check,
  scheduleWorkOrderVisit: m.save,
}));
vi.mock("../useWorkOrderPeople", () => ({
  useWorkOrderPeople: () => ({
    data: [
      { user_id: id(2), display_name: "Vandløb A", can_execute: true },
      { user_id: id(3), display_name: "Vandløb B", can_execute: true },
    ],
  }),
}));
import { WorkOrderVisitPlanner } from "../WorkOrderVisitPlanner";
import { emptyWorkOrderPlan, WorkOrderPlanSchema } from "@/lib/work-order-plan";
const id = (n: number) => "10000000-0000-4000-8000-" + n.toString().padStart(12, "0");
const task = {
  action_id: id(30),
  project_id: id(5),
  organization_id: id(4),
  plan_version_id: id(6),
  assignment_id: id(7),
  planned_start: "2026-12-09",
  planned_end: "2026-12-09",
  visit_time: { start: "09:00", end: "10:00" },
  assignment_mode: "person" as const,
  candidate_user_ids: [id(2)],
  claimed_by: null,
};
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, cache: QueryClient;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
async function render() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <WorkOrderVisitPlanner task={task} actorId={id(1)} onSaved={m.saved} onBusy={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await flush();
}
async function change(label: string, value: string) {
  const field = [...host.querySelectorAll("label")]
    .find((el) => el.firstChild?.textContent === label)!
    .querySelector("input,textarea,select")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(
      new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
  await flush();
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
});
describe("plan visits from the week plan", () => {
  it("checks the selected person's clock time, warns on a booked interval and moves into a free one", async () => {
    m.check.mockImplementation(({ data }) =>
      Promise.resolve(
        data.personId === id(3) && data.visitTime?.start === "09:00"
          ? [
              {
                action_id: id(31),
                plan_id: id(8),
                title: "Tilsyn ved åen",
                project_name: "Byggeplads",
                start_day: task.planned_start,
                end_day: task.planned_end,
                visit_time: task.visit_time,
                exact: true,
              },
            ]
          : [],
      ),
    );
    m.save.mockResolvedValue(id(9));
    await render();
    await change("Udfører", id(3));
    expect(host.textContent).toContain("Sammenfald i klokkeslæt");
    expect(host.textContent).toContain("Tilsyn ved åen");
    await change("Til klokken", "11:00");
    await change("Fra klokken", "10:00");
    expect(host.textContent).toContain("Ingen andre tildelte besøg med overlap");
    await change("Begrundelse", "Aftalt med driftslederen");
    await act(async () => host.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
    await flush();
    expect(m.save).toHaveBeenCalledWith({
      data: expect.objectContaining({
        personId: id(3),
        planId: id(6),
        assignmentId: id(7),
        visitTime: { start: "10:00", end: "11:00" },
        seenPlanIds: [],
      }),
    });
    expect(m.saved).toHaveBeenCalledOnce();
  });
  it("leaves a date-only conflict advisory and carries the reviewed version to the write", async () => {
    m.check.mockResolvedValue([
      {
        action_id: id(32),
        plan_id: id(11),
        title: "Dato uden tid",
        project_name: "Eng",
        start_day: task.planned_start,
        end_day: task.planned_end,
        visit_time: null,
        exact: false,
      },
    ]);
    await render();
    await change("Begrundelse", "Aftalt i marken");
    expect(host.textContent).toContain("Muligt overlap på datoen");
    const button = host.querySelector<HTMLButtonElement>("button[type=submit]")!;
    expect(button.textContent).toBe("Gem besøg trods overlap");
    await act(async () => button.click());
    await flush();
    expect(m.save.mock.calls[0][0].data.seenPlanIds).toEqual([id(11)]);
  });
  it("preserves old date-only plans, rejecting partial or invalid clock intervals", () => {
    const old = {
      ...emptyWorkOrderPlan("Tilsyn"),
      plannedStart: task.planned_start,
      plannedEnd: task.planned_end,
    };
    expect(WorkOrderPlanSchema.parse(old)).toEqual(old);
    expect(
      WorkOrderPlanSchema.safeParse({ ...old, visitTime: { start: "10:00", end: "10:00" } })
        .success,
    ).toBe(false);
    expect(WorkOrderPlanSchema.safeParse({ ...old, visitTime: { start: "10:00" } }).success).toBe(
      false,
    );
    expect(
      WorkOrderPlanSchema.safeParse({ ...old, visitTime: { start: "24:00", end: "25:00" } })
        .success,
    ).toBe(false);
    expect(WorkOrderPlanSchema.safeParse({ ...old, visitTime: task.visit_time }).success).toBe(
      true,
    );
  });
});
