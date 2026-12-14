// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkOrderRequestError } from "@/lib/work-order-access";
import type { WorkOrderReviewContext } from "@/lib/work-order-review";
import {
  actor,
  context,
  id,
  input,
  scope,
  submission,
} from "@/services/__tests__/work-order-submission-fixture";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  context: vi.fn(),
  approval: vi.fn(),
  list: vi.fn(),
  save: vi.fn(),
  original: vi.fn(),
  editing: vi.fn(),
  openPart: vi.fn(),
  followUp: vi.fn(),
  approvedPacket: undefined as WorkOrderReviewContext["packet"] | undefined,
}));
vi.mock("@/lib/auth", () => ({ useAuth: m.auth }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({ useBlocker: vi.fn() }));
vi.mock("@/lib/work-order-submission.functions", () => ({
  hasProjectWorkOrderSubmissionApproval: m.approval,
  getProjectWorkOrderSubmissionContext: m.context,
  listProjectWorkOrderSubmissions: m.list,
  saveProjectWorkOrderSubmission: m.save,
}));
vi.mock("@/lib/work-order-evidence.functions", () => ({
  getProjectWorkOrderEvidenceOriginal: m.original,
}));
vi.mock("../WorkOrderExecutionReference", () => ({
  WorkOrderExecutionReference: () => <p>Valgt historisk udførelse</p>,
}));
import { WorkOrderSubmissionPanel } from "../WorkOrderSubmissionPanel";
vi.mock("../WorkOrderReviewControls", () => ({
  WorkOrderReviewControls: ({
    flaggedOriginals,
    onPhase,
    onCreateApprovedFollowUp,
    onOpenSubmissionVersion,
    onInspectSubmission,
  }: {
    flaggedOriginals?: (id: string, version: number) => string[];
    onPhase: (phase: "approved") => void;
    onOpenSubmissionVersion?: (version: number) => void;
    onInspectSubmission?: (id: string, origin: HTMLAnchorElement) => boolean;
    onCreateApprovedFollowUp?: (packet: NonNullable<WorkOrderReviewContext["packet"]>) => void;
  }) =>
    m.approvedPacket && onCreateApprovedFollowUp ? (
      <>
        <button onClick={() => onPhase("approved")}>Simulér godkendelse</button>
        <output data-check="warnings">
          {flaggedOriginals?.(m.approvedPacket!.id, m.approvedPacket!.version).join(", ")}
        </output>
        <button onClick={() => onCreateApprovedFollowUp(m.approvedPacket!)}>
          Forbered opfølgning
        </button>
        <button onClick={() => onOpenSubmissionVersion?.(1)}>Se afleveringsversion 1</button>
        <a
          href="#source"
          onClick={(event) => {
            if (onInspectSubmission?.(m.approvedPacket!.id, event.currentTarget))
              event.preventDefault();
          }}
        >
          Se aktuelt gennemgangsgrundlag
        </a>
      </>
    ) : null,
}));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, cache: QueryClient;
const account = {
  user: { id: actor },
  currentOrg: { id: scope.organizationId },
  currentProject: { id: scope.projectId, name: "Prøvepark Nord" },
};
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}
async function render(readOnly = false, active = true, requestedVersion?: number, account = actor) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <WorkOrderSubmissionPanel
          scope={scope}
          actorId={account}
          actionId={scope.actionId}
          readOnly={readOnly}
          active={active}
          canCreateReport={!!m.approvedPacket}
          requestedVersion={requestedVersion}
          onEditing={m.editing}
          onOpenPart={m.openPart}
          onFollowUp={m.followUp}
        />
      </QueryClientProvider>,
    ),
  );
  await settle();
  await settle();
}
async function fill(value = input.note) {
  const textarea = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea,
      value,
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === text,
  );
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
  await settle();
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  m.approvedPacket = undefined;
  m.auth.mockReturnValue(account);
  m.context.mockResolvedValue(context());
  m.approval.mockResolvedValue(false);
  m.list.mockResolvedValue({ items: [], nextBeforeVersion: null });
  m.save.mockResolvedValue(submission());
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});
describe("submission preparation on the existing task", () => {
  it("viser den fastholdte kilde og holder bilag, registrering og aflevering adskilt", async () => {
    const row = submission(3);
    const photo = row.snapshot.evidence[0];
    photo.observation_snapshot.version = 2;
    photo.original_snapshot.capturedAt = "2026-11-02T18:24:00Z";
    m.list.mockResolvedValue({ items: [row, submission(1)], nextBeforeVersion: null });
    await render(true);
    const [source, earlier] = host.querySelectorAll<HTMLDetailsElement>("article details details");
    const summary = source.querySelector("summary")!;
    expect(summary.textContent).toBe("Vis kilde");
    expect(summary.getAttribute("aria-label")).toBe("Vis kilde til foto 1 i afleveringsversion 3");
    await act(async () => summary.click());
    expect(source.open).toBe(true);
    expect(source.textContent).toContain("Prøvepark Nord");
    expect(source.textContent).toContain("Bilag v1 · Registrering v2");
    expect(source.textContent).toContain("Afleveringsversion 3");
    expect(source.querySelector("time")?.dateTime).toBe(photo.original_snapshot.capturedAt);
    expect(source.querySelector("time")?.textContent).toContain("19.24");
    expect(earlier.textContent).toContain("Ukendt optagetid");
    expect(earlier.querySelector("time")).toBeNull();
    expect(earlier.textContent).toContain("Bilag v1 · Registrering v1");
    expect(earlier.textContent).toContain("Afleveringsversion 1");
    expect(m.original).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });

  it.each([
    { currentOrg: { id: id(77) } },
    { currentProject: { id: id(99), name: "Anden sag" } },
    { currentProject: null },
  ])("viser sags-id uden at låne navn fra et andet valg (%j)", async (other) => {
    m.auth.mockReturnValue({ ...account, ...other });
    m.list.mockResolvedValue({ items: [submission()], nextBeforeVersion: null });
    await render(true);
    const source = host.querySelector("article details details")!;
    expect(source.textContent).toContain(scope.projectId);
    expect(source.textContent).not.toMatch(/Prøvepark Nord|Anden sag/);
  });

  it.each(["adgang", "sag", "bruger", "version", "inaktiv", "ny kobling", "valg"])(
    "ignorerer et sent originalfoto ved skift i %s",
    async (change) => {
      const row = submission(2);
      m.list.mockResolvedValue({ items: [row, submission(1)], nextBeforeVersion: null });
      let finish!: () => void;
      m.original.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = () =>
            resolve({
              url: "https://example.invalid/late",
              sha256: row.snapshot.evidence[0].original_snapshot.sha256,
            });
        }),
      );
      await render(true);
      const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      try {
        await click("Åbn fastholdt originalfoto");
        expect(m.original).toHaveBeenCalledTimes(1);
        if (change === "adgang" || change === "ny kobling") {
          if (change === "adgang") m.context.mockRejectedValue(new WorkOrderRequestError("access"));
          else {
            const replacement = submission(2);
            replacement.snapshot.evidence[0].version = 2;
            m.list.mockResolvedValue({ items: [replacement], nextBeforeVersion: null });
          }
          await act(async () => {
            await cache.invalidateQueries({ queryKey: ["work-order-submission", actor] });
          });
        } else if (change === "valg") {
          const sources = host.querySelectorAll<HTMLElement>("article details details summary");
          await act(async () => sources[1].click());
        } else {
          if (change === "sag") m.auth.mockReturnValue({ ...account, currentProject: null });
          if (change === "bruger") m.auth.mockReturnValue({ ...account, user: { id: id(9) } });
          await render(true, change !== "inaktiv", change === "version" ? 1 : undefined);
          m.auth.mockReturnValue(account);
          await render(true);
        }
        await act(async () => finish());
        expect(open).not.toHaveBeenCalled();
        expect(m.save).not.toHaveBeenCalled();
      } finally {
        open.mockRestore();
      }
    },
  );

  it("lader et sent modelsvar på 0,03 ligge efter godkendelse af version 2", async () => {
    const packet = submission(2);
    const original = JSON.stringify(packet);
    m.approvedPacket = {
      id: packet.id,
      version: packet.version,
      plan_version_id: packet.plan_version_id,
      assignment_version_id: packet.assignment_version_id,
      execution_revision_id: packet.execution_revision_id,
    };
    m.list.mockResolvedValue({ items: [packet], nextBeforeVersion: null });
    await render();
    await settle();
    const field = host.querySelector<HTMLInputElement>('article input[type="file"]')!;
    const analysis = (score: number) =>
      JSON.stringify({
        schema: "freyra.photo.v1",
        job_id: packet.action_id,
        revision: packet.version,
        photo_sha256: packet.snapshot.evidence[0].original_snapshot.sha256,
        model_version: "demo-1",
        status: "experimental",
        suggestion: score >= 0.5 ? "review" : "no_signal",
        score,
      });
    const pick = async (text: () => Promise<string>) => {
      Object.defineProperty(field, "files", { value: [{ size: 256, text }], configurable: true });
      await act(async () => {
        field.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    await pick(async () => analysis(0.958));
    expect(host.textContent).toContain("Efterse foto");
    let late!: (value: string) => void;
    await pick(
      () =>
        new Promise<string>((resolve) => {
          late = resolve;
        }),
    );
    await click("Simulér godkendelse");
    await act(async () => late(analysis(0.03)));
    expect(field.disabled).toBe(true);
    expect(host.textContent).toContain("Efterse foto");
    expect(host.textContent).not.toContain("Intet udslag");
    expect(host.textContent).not.toContain("0.958");
    expect(JSON.stringify(packet)).toBe(original);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("bevarer advarslen for F03 efter F02 uden at blande versioner", async () => {
    const packet = submission(2);
    const evidence = packet.snapshot.evidence[0];
    packet.snapshot.evidence = ["1", "2", "3"].map((digit, index) => ({
      ...evidence,
      id: id(700 + index),
      evidence_id: id(710 + index),
      upload_id: id(720 + index),
      original_snapshot: {
        ...evidence.original_snapshot,
        uploadId: id(720 + index),
        sha256: digit.repeat(64),
        storagePath: scope.projectId + "/field-uploads/" + id(720 + index) + "/original",
      },
    }));
    m.approvedPacket = {
      id: packet.id,
      version: packet.version,
      plan_version_id: packet.plan_version_id,
      assignment_version_id: packet.assignment_version_id,
      execution_revision_id: packet.execution_revision_id,
    };
    m.list.mockResolvedValue({ items: [packet, submission(1)], nextBeforeVersion: null });
    await render();
    await settle();
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="#source"]')!.click());
    const check = () => host.querySelector('[data-check="warnings"]')?.textContent;
    const inspect = async (index: number, mark: boolean) => {
      const field = host.querySelectorAll<HTMLInputElement>('article input[type="file"]')[index];
      const answer = {
        schema: "freyra.photo.v1",
        job_id: packet.action_id,
        revision: packet.version,
        photo_sha256: packet.snapshot.evidence[index].original_snapshot.sha256,
        model_version: "demo-1",
        status: "experimental",
        suggestion: mark ? "review" : "no_signal",
        score: mark ? 0.98 : 0.11,
      };
      Object.defineProperty(field, "files", {
        value: [{ size: 256, text: async () => JSON.stringify(answer) }],
        configurable: true,
      });
      await act(async () => {
        field.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    await inspect(2, true);
    expect(check()).toContain("Foto 3 (3333333333…)");
    await inspect(1, false);
    await click("Tilbage til faglig gennemgang");
    expect(check()).toBe("Foto 3 (3333333333…)");
    m.approvedPacket = { ...m.approvedPacket!, version: 1, id: submission(1).id };
    await render();
    expect(check()).toBe("");
    expect(m.save).not.toHaveBeenCalled();
  });

  it("viser kun lokale billedsvar på den rette version og lader original og job være tilgængelige", async () => {
    const packet = submission(2);
    const ev = packet.snapshot.evidence[0];
    const answer = {
      schema: "freyra.photo.v1",
      job_id: packet.action_id,
      revision: packet.version,
      photo_sha256: ev.original_snapshot.sha256,
      model_version: "demo-1",
      status: "experimental",
      suggestion: "review",
      score: 0.51,
    };
    m.list.mockResolvedValue({ items: [packet], nextBeforeVersion: null });
    await render();
    await settle();
    await click("Vis billedkontrol");
    const field = host.querySelector<HTMLInputElement>('article input[type="file"]')!;
    const pick = async (text: () => Promise<string>) => {
      Object.defineProperty(field, "files", { value: [{ size: 256, text }], configurable: true });
      await act(async () => field.dispatchEvent(new Event("change", { bubbles: true })));
    };
    const show = (changes: Record<string, unknown>) =>
      pick(async () => JSON.stringify({ ...answer, ...changes }));
    await show({});
    expect(host.textContent).toContain("Efterse foto");
    await show({ revision: 1 });
    expect(host.textContent).toContain("Analyse utilgængelig");
    expect(host.textContent).toContain("passer ikke");
    expect(host.textContent).not.toContain("Efterse foto");
    let finish!: (value: string) => void;
    await pick(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    await show({ suggestion: "no_signal", score: 0.12 });
    await act(async () => finish(JSON.stringify(answer)));
    expect(host.textContent).toContain("Intet udslag");
    expect(host.textContent).not.toContain("Efterse foto");
    await show({ suggestion: "unavailable", score: null });
    expect(host.textContent).toContain("Analyse utilgængelig");
    expect(host.textContent).toContain("Åbn fastholdt originalfoto");
    expect(m.save).not.toHaveBeenCalled();
    expect(m.original).not.toHaveBeenCalled();
    const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      m.original.mockResolvedValueOnce({
        url: "https://example.invalid/wrong",
        sha256: "f".repeat(64),
      });
      await click("Åbn fastholdt originalfoto");
      expect(open).not.toHaveBeenCalled();
      expect(host.textContent).toContain("svarer ikke til den gemte aflevering");
      m.original.mockResolvedValueOnce({
        url: "https://example.invalid/photo",
        sha256: answer.photo_sha256,
      });
      await click("Åbn fastholdt originalfoto");
      expect(m.original).toHaveBeenLastCalledWith({
        data: { ...scope, id: ev.id, expectedActorId: actor },
      });
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      open.mockRestore();
    }
  });

  it("opens the exact saved material without leaving the review and returns keyboard focus", async () => {
    const reviewed = submission(2);
    m.approvedPacket = {
      id: reviewed.id,
      version: reviewed.version,
      plan_version_id: reviewed.plan_version_id,
      assignment_version_id: reviewed.assignment_version_id,
      execution_revision_id: reviewed.execution_revision_id,
    };
    m.list.mockResolvedValue({ items: [submission(3), reviewed], nextBeforeVersion: null });
    await render();
    const link = host.querySelector<HTMLAnchorElement>('a[href="#source"]')!;
    await act(async () => link.click());
    const [newer, exact] = host.querySelectorAll("article > details");
    expect(newer.hasAttribute("open")).toBe(false);
    expect(exact.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(exact.querySelector("summary"));
    await click("Tilbage til faglig gennemgang");
    expect(document.activeElement).toBe(link);
    expect(host.textContent).toContain("Forbered opfølgning");
  });

  it("prepares the follow-up from the approved packet's pinned plan", async () => {
    const approved = submission(2);
    m.approvedPacket = {
      id: approved.id,
      version: approved.version,
      plan_version_id: approved.snapshot.plan.id,
      assignment_version_id: approved.snapshot.assignment.id,
      execution_revision_id: approved.execution_revision_id,
    };
    m.list.mockImplementation(({ data }) =>
      Promise.resolve({
        items: [data.beforeVersion === 3 ? approved : submission(4)],
        nextBeforeVersion: null,
      }),
    );
    await render();
    await click("Forbered opfølgning");
    expect(m.followUp).toHaveBeenCalledWith({
      ...approved.snapshot.plan,
      action_id: scope.actionId,
    });
  });
  it("starts a follow-up directly from the saved approved version, even with a newer packet", async () => {
    const approved = submission(1);
    const current = submission(8);
    current.snapshot.plan.plan.instructions = "Nyere arbejdsinstruktion";
    m.approvedPacket = {
      id: current.id,
      version: current.version,
      plan_version_id: current.snapshot.plan.id,
      assignment_version_id: current.snapshot.assignment.id,
      execution_revision_id: current.execution_revision_id,
    };
    m.approval.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    m.list.mockImplementation(({ data }) =>
      Promise.resolve({
        items: [data.beforeVersion === 2 ? approved : current],
        nextBeforeVersion: null,
      }),
    );
    await render(true, true, 1);
    expect(host.textContent).not.toContain("Opret opfølgning fra denne aflevering");
    expect(m.approval).not.toHaveBeenCalled();
    await render(false, true, 1);
    expect(host.textContent).not.toContain("Opret opfølgning fra denne aflevering");
    await click("Genindlæs afleveringsversion");
    await click("Opret opfølgning fra denne aflevering");
    expect(m.approval).toHaveBeenCalledWith({
      data: { ...scope, submissionId: approved.id, planVersionId: approved.snapshot.plan.id },
    });
    expect(m.followUp).toHaveBeenCalledExactlyOnceWith({
      ...approved.snapshot.plan,
      action_id: scope.actionId,
    });
  });
  it("loads the report's exact submission directly and lets users return to full history", async () => {
    m.approvedPacket = {
      id: id(88),
      version: 8,
      plan_version_id: id(3),
      assignment_version_id: id(4),
      execution_revision_id: id(5),
    };
    m.list.mockImplementation(({ data }) =>
      Promise.resolve({
        items: data.beforeVersion === 2 ? [submission(1)] : [submission(8)],
        nextBeforeVersion: null,
      }),
    );
    await render(false, true, 1);
    expect(m.list).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionId: scope.actionId, beforeVersion: 2, pageSize: 1 }),
    });
    expect(host.querySelector("article h4")?.textContent).toBe("Afleveringsversion 1");
    expect(host.textContent).not.toContain("Forbered opfølgning");
    expect(host.querySelector("textarea")).toBeNull();
    await click("Vis alle afleveringsversioner");
    expect(host.querySelector("article h4")?.textContent).toBe("Afleveringsversion 8");
    expect(host.textContent).toContain("Forbered opfølgning");
    await click("Se afleveringsversion 1");
    expect(host.querySelector("article h4")?.textContent).toBe("Afleveringsversion 1");
    expect(host.textContent).not.toContain("Forbered opfølgning");
  });

  it("shows required fields and units from each saved submission's own job card", async () => {
    const previous = submission();
    const current = submission(2);
    previous.snapshot.plan.plan.plannedMethod = "Manuel optælling";
    current.snapshot.plan.plan.profile = "grazing";
    current.snapshot.plan.plan.plannedMethod = "Optælling langs transekt";
    const fields = current.snapshot.evidence[0].observation_snapshot.template.fields;
    fields[0] = { ...fields[0], label: "Optalte planter", unit: "stk.", required: false };
    m.list.mockResolvedValue({ items: [current, previous], nextBeforeVersion: null });
    await render();
    const [latest, original] = host.querySelectorAll("article");
    expect(latest.textContent).toContain("Metodeprofil ved aflevering · Græsningspleje");
    expect(latest.textContent).toContain(
      "Planlagt metode ved aflevering · Optælling langs transekt",
    );
    expect(original.textContent).toContain("Metodeprofil ved aflevering · Natur");
    expect(original.textContent).toContain("Planlagt metode ved aflevering · Manuel optælling");
    const labels = [...host.querySelectorAll("dt")].map((label) => label.textContent);
    expect(labels).toContain("Optalte planter (stk.)");
    expect(labels).toContain("Antal · Nødvendigt felt");
    expect(labels).not.toContain("Optalte planter (stk.) · Nødvendigt felt");
    const values = [...host.querySelectorAll("dd")].map((value) => value.textContent);
    expect(values).toContain("0");
    expect(values).toContain("Nej");
  });

  it("rechecks after opening a correction and preserves the written note", async () => {
    m.context.mockResolvedValueOnce({ ...context(), gaps: ["evidence_missing"] });
    await render();
    expect(host.textContent).toContain("Dette mangler");
    await fill();
    await click("Åbn Dokumentation");
    expect(m.openPart).toHaveBeenCalledWith("evidence");
    await render(false, false);
    m.context.mockResolvedValue(context());
    await render();
    expect(host.textContent).not.toContain("Dette mangler");
    expect(host.textContent).toContain("Grundlaget er klar til at blive gemt");
    expect(host.querySelector("textarea")?.value).toBe(input.note);
  });
  it("shows concrete gaps and cannot save an incomplete task", async () => {
    m.context.mockResolvedValue({
      ...context(),
      gaps: ["evidence_missing", "task_blocked", "plan_incomplete"],
    });
    await render();
    const shortcuts = [...host.querySelectorAll("button")]
      .map((button) => button.textContent)
      .filter((label) => label === "Åbn Arbejdsgrundlag" || label === "Åbn Dokumentation");
    expect(shortcuts).toEqual(["Åbn Arbejdsgrundlag", "Åbn Dokumentation"]);
    await click("Åbn Arbejdsgrundlag");
    await click("Åbn Dokumentation");
    expect(m.openPart.mock.calls).toEqual([["plan"], ["evidence"]]);
    await fill();
    expect(host.textContent).toContain("Opgavens blokering skal afklares");
    expect(
      [...host.querySelectorAll("button")].find((b) => b.textContent === "Gem afleveringsversion")
        ?.disabled,
    ).toBe(true);
    expect(m.save).not.toHaveBeenCalled();
  });
  it("retries an uncertain save with the same identity and keeps the note until confirmed", async () => {
    m.save
      .mockRejectedValueOnce(new WorkOrderRequestError("unavailable"))
      .mockResolvedValueOnce(submission());
    await render();
    await fill();
    await click("Gem afleveringsversion");
    expect(host.querySelector("textarea")?.value).toBe(input.note);
    expect(host.querySelector("textarea")?.disabled).toBe(true);
    expect(
      [...host.querySelectorAll("button")].find((b) => b.textContent === "Hent aktuelt grundlag")
        ?.disabled,
    ).toBe(true);
    const first = m.save.mock.calls[0][0];
    await click("Prøv samme gemning igen");
    expect(m.save.mock.calls[1][0]).toEqual(first);
    expect(host.querySelector("textarea")?.value).toBe("");
    expect(host.textContent).toContain("Afleveringsversion 1 er gemt");
  });
  it("keeps the draft across permission-check failure without exposing cached history", async () => {
    m.list.mockResolvedValue({ items: [submission()], nextBeforeVersion: null });
    await render();
    await fill();
    m.context.mockRejectedValue(new WorkOrderRequestError("access"));
    await act(async () => {
      await cache.invalidateQueries({ queryKey: ["work-order-submission", actor] });
    });
    await settle();
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).not.toContain("Afleveringsversion 1");
    m.context.mockResolvedValue(context());
    await click("Hent aktuelt grundlag");
    expect(host.querySelector("textarea")?.value).toBe(input.note);
  });
  it("does not offer mutation controls in the read-only task entry", async () => {
    m.list.mockResolvedValue({ items: [submission()], nextBeforeVersion: null });
    await render(true);
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).toContain("Afleveringsversion 1");
    expect(host.textContent).toContain("Fastholdt grundlag");
    expect(host.textContent).not.toContain("Mål ved aflevering");
  });
  it("shows the frozen target, including a maximum of zero", async () => {
    const row = submission();
    row.snapshot.indicatorTarget = {
      indicatorId: id(96),
      label: "Fund af invasiv art",
      value: 0,
      direction: "at_most",
      unit: "stk.",
    };
    m.list.mockResolvedValue({ items: [row], nextBeforeVersion: null });
    await render(true);
    expect(host.textContent).toContain("Mål ved aflevering");
    expect(host.textContent).toContain("Fund af invasiv art");
    expect(host.textContent).toContain("Højst 0 stk.");
  });
  it("preserves zero, false and unknown dates in the frozen version", async () => {
    m.list.mockResolvedValue({ items: [submission()], nextBeforeVersion: null });
    await render(true);
    expect([...host.querySelectorAll("dd")].map((el) => el.textContent)).toEqual([
      "0",
      "Nej",
      "Ukendt",
    ]);
    expect(host.textContent).toContain("Planlagt fra: Ukendt");
  });
  it("rejects a response belonging to a different actor at the UI boundary", async () => {
    m.context.mockResolvedValue({ ...context(), user_id: id(9) });
    m.list.mockResolvedValue({ items: [submission()], nextBeforeVersion: null });
    await render();
    expect(m.list).not.toHaveBeenCalled();
    expect(host.querySelector("textarea")).toBeNull();
  });
  it("refreshes a revisited clean panel, while a draft keeps its original preflight", async () => {
    await render(false, true);
    const calls = m.context.mock.calls.length;
    await render(false, false);
    await render(false, true);
    expect(m.context.mock.calls.length).toBeGreaterThan(calls);
    await fill();
    const dirtyCalls = m.context.mock.calls.length;
    await render(false, false);
    await render(false, true);
    expect(m.context.mock.calls.length).toBe(dirtyCalls);
  });
});

describe("original photo in the manager's review", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    m.original.mockReset();
  });
  const button = "Åbn fastholdt originalfoto";
  const signed = { url: "https://example.invalid/test", sha256: "a".repeat(64) };
  function setup() {
    const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    m.list.mockResolvedValue({ items: [submission(2), submission(1)], nextBeforeVersion: null });
    return open;
  }
  it("only opens a signed original matching the pinned SHA-256", async () => {
    const open = setup();
    m.original
      .mockResolvedValueOnce({ ...signed, sha256: "b".repeat(64) })
      .mockResolvedValueOnce(signed);
    await render(false, true, 2);
    await click(button);
    expect(open).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Originalen svarer ikke");
    await click(button);
    expect(open).toHaveBeenCalledTimes(1);
    expect(m.original).toHaveBeenLastCalledWith({
      data: { ...scope, expectedActorId: actor, id: submission(2).snapshot.evidence[0].id },
    });
  });
  it.each(["version", "panel", "account"])(
    "discards a late response after %s changes and returns",
    async (change) => {
      const open = setup();
      let done!: (r: typeof signed) => void;
      m.original
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              done = resolve;
            }),
        )
        .mockResolvedValueOnce(signed);
      await render(false, true, 2);
      await click(button);
      if (change === "account") {
        m.context.mockResolvedValue({ ...context(), user_id: id(777) });
        await render(false, true, 2, id(777));
        m.context.mockResolvedValue(context());
      } else if (change === "panel") await render(false, false, 2);
      else await render(false, true, 1);
      await render(false, true, 2);
      await act(async () => done(signed));
      await settle();
      expect(open).not.toHaveBeenCalled();
      await click(button);
      expect(open).toHaveBeenCalledTimes(1);
    },
  );
});
