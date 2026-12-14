import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useBlocker } from "@tanstack/react-router";
import {
  hasProjectWorkOrderSubmissionApproval,
  getProjectWorkOrderSubmissionContext,
  listProjectWorkOrderSubmissions,
  saveProjectWorkOrderSubmission,
} from "@/lib/work-order-submission.functions";
import { getProjectWorkOrderEvidenceOriginal } from "@/lib/work-order-evidence.functions";
import { submissionGapLabels, type SubmissionVersion } from "@/lib/work-order-submission";
import { RequiredJobCards } from "./RequiredJobCards";
import { workOrderProfileLabels } from "@/lib/work-order-plan";
import { WorkOrderRequestError } from "@/lib/work-order-access";
import { useAuth } from "@/lib/auth";
import type { ProjectScope } from "@/services/project-workspace-service";
import { WorkOrderExecutionReference } from "./WorkOrderExecutionReference";
import { PhotoInspectionHint } from "./PhotoInspectionHint";
import { useWorkOrderEditorLock } from "./useWorkOrderEditorLock";
import { WorkOrderReviewControls } from "./WorkOrderReviewControls";
import { WORK_ORDER_PARTS, type WorkOrderView } from "@/lib/work-order-navigation";
import type { WorkOrderStatus } from "@/lib/work-order-lifecycle";

const button = "min-h-11 rounded-xl border px-4 py-2 text-sm disabled:opacity-50";
const captureTime = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Copenhagen",
});
type SubmissionPhoto = SubmissionVersion["snapshot"]["evidence"][number];

function PhotoSource({
  photo,
  label,
  project,
  version,
  onChoose,
}: {
  photo: SubmissionPhoto;
  label: string;
  project: string;
  version: number;
  onChoose: () => void;
}) {
  const { capturedAt } = photo.original_snapshot;
  return (
    <details className="rounded-xl border bg-muted/30 px-3">
      <summary
        className="min-h-11 cursor-pointer py-3 font-medium text-primary"
        aria-label={"Vis kilde til " + label}
        onClick={onChoose}
      >
        Vis kilde
      </summary>
      <div className="space-y-1 pb-3">
        <p className="font-medium">{project}</p>
        <p>
          {capturedAt && Number.isFinite(Date.parse(capturedAt)) ? (
            <time dateTime={capturedAt}>
              Optaget {captureTime.format(new Date(capturedAt))} dansk tid
            </time>
          ) : (
            "Ukendt optagetid"
          )}
        </p>
        <p>
          Bilag v{photo.version} · Registrering v{photo.observation_snapshot.version}
        </p>
        <p>Afleveringsversion {version}</p>
      </div>
    </details>
  );
}

const gapDestination: Record<keyof typeof submissionGapLabels, WorkOrderView> = {
  plan_incomplete: "plan",
  assignment_invalid: "plan",
  execution_incomplete: "execution",
  not_performed: "plan",
  task_blocked: "plan",
  lifecycle_basis_changed: "plan",
  observation_needs_review: "evidence",
  observation_incomplete: "evidence",
  required_job_card_missing: "evidence",
  original_unavailable: "evidence",
  evidence_missing: "evidence",
  too_many_evidence: "evidence",
  packet_too_large: "evidence",
};

export function WorkOrderSubmissionPanel({
  scope,
  actorId,
  actionId,
  readOnly = false,
  allowReviewInReadOnly = false,
  canCreateReport = false,
  active = true,
  requestedVersion,
  onEditing,
  onOpenPart,
  onFollowUp,
}: {
  scope: ProjectScope;
  actorId: string;
  actionId: string;
  readOnly?: boolean;
  allowReviewInReadOnly?: boolean;
  canCreateReport?: boolean;
  active?: boolean;
  requestedVersion?: number;
  onEditing?: (value: boolean) => void;
  onOpenPart?: (part: WorkOrderView, correction?: WorkOrderCorrectionNote) => void;
  onFollowUp?: (source: WorkOrderFollowUpSource) => void;
}) {
  const cache = useQueryClient();
  const { user, currentOrg, currentProject, authError, loading, refreshing } = useAuth();
  // Mine opgaver can include a different project from the one selected in the app.
  const projectName =
    currentOrg?.id === scope.organizationId && currentProject?.id === scope.projectId
      ? currentProject.name?.trim()
      : null;
  const contextFn = useServerFn(getProjectWorkOrderSubmissionContext);
  const approvalFn = useServerFn(hasProjectWorkOrderSubmissionApproval);
  const historyFn = useServerFn(listProjectWorkOrderSubmissions);
  const saveFn = useServerFn(saveProjectWorkOrderSubmission);
  const originalFn = useServerFn(getProjectWorkOrderEvidenceOriginal);
  const [note, setNote] = useState("");
  const evidenceDetailsId = useId();
  const [inspectedId, setInspectedId] = useState<string>();
  const [flaggedPhotos, setFlaggedPhotos] = useState(() => new Set<string>());
  const flagPhoto = useCallback((key: string, flagged: boolean) => {
    setFlaggedPhotos((previous) => {
      if (previous.has(key) === flagged) return previous;
      const next = new Set(previous);
      if (flagged) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  function photoKey(packet: SubmissionVersion, evidence: SubmissionPhoto) {
    return JSON.stringify([
      actorId,
      scope.organizationId,
      scope.projectId,
      packet.action_id,
      packet.id,
      packet.version,
      evidence.id,
      evidence.version,
      evidence.observation_version_id,
      evidence.observation_snapshot.version,
      evidence.original_snapshot.uploadId,
      evidence.original_snapshot.sha256,
    ]);
  }
  const inspectOrigin = useRef<HTMLAnchorElement | null>(null);
  const [busy, setBusy] = useState(false),
    [opening, setOpening] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [reviewEditing, setReviewEditing] = useState(false);
  const [reviewPhase, setReviewPhase] = useState<WorkOrderStatus | undefined>(undefined);
  const reviewClosed = ["submitted", "approved", "returned", "cancelled"].includes(
    reviewPhase ?? "",
  );
  const inFlight = useRef(false),
    alive = useRef(true);
  const originalRequest = useRef<symbol | null>(null);
  const attempt = useRef<{ signature: string; requestId: string } | undefined>(undefined);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const task = { ...scope, actionId };
  const key = useMemo(
    () => ["work-order-submission", actorId, scope.organizationId, scope.projectId, actionId],
    [actorId, scope.organizationId, scope.projectId, actionId],
  );
  const requestLocked = busy || opening || uncertain || reviewEditing;
  const locked = !!note || requestLocked;
  useWorkOrderEditorLock(locked, onEditing);
  useBlocker({ shouldBlockFn: () => locked, enableBeforeUnload: locked });
  const context = useQuery({
    queryKey: [...key, "context"],
    queryFn: () => contextFn({ data: task }),
    retry: false,
    refetchOnWindowFocus: !locked,
    refetchOnReconnect: !locked,
  });
  const c = context.data;
  const refreshOnReturn = !requestLocked && (!note || !!c?.gaps?.length);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current && refreshOnReturn)
      void cache.invalidateQueries({ queryKey: key });
    wasActive.current = active;
  }, [active, refreshOnReturn, cache, key]);
  const authorized =
    !loading &&
    !authError &&
    user?.id === actorId &&
    !context.isError &&
    c?.user_id === actorId &&
    c.action_id === actionId &&
    c.project_id === scope.projectId &&
    c.organization_id === scope.organizationId;
  const [showAllForVersion, setShowAllForVersion] = useState<number>();
  const selectedVersion = showAllForVersion === requestedVersion ? undefined : requestedVersion;
  const canFollowUpFromSavedVersion =
    authorized && !!selectedVersion && canCreateReport && !readOnly && !!onFollowUp;
  const writable = authorized && !!c?.can_prepare && !readOnly && !selectedVersion;
  const historyKey = [...key, "history", selectedVersion];
  const history = useInfiniteQuery({
    queryKey: historyKey,
    initialPageParam: selectedVersion && selectedVersion < 2147483647 ? selectedVersion + 1 : null,
    queryFn: ({ pageParam }) =>
      historyFn({ data: { ...task, beforeVersion: pageParam, pageSize: selectedVersion ? 1 : 5 } }),
    getNextPageParam: (page) =>
      selectedVersion ? undefined : (page.nextBeforeVersion ?? undefined),
    enabled: authorized,
    retry: false,
    refetchOnWindowFocus: !locked,
    refetchOnReconnect: !locked,
  });
  const visibleVersions = history.data?.pages
    .flatMap((page) => page.items)
    .filter(
      (row) =>
        (!selectedVersion || row.version === selectedVersion) &&
        row.organization_id === scope.organizationId &&
        row.project_id === scope.projectId &&
        row.action_id === actionId &&
        row.snapshot.evidence.every(
          (ev) =>
            ev.organization_id === scope.organizationId &&
            ev.project_id === scope.projectId &&
            ev.action_id === actionId &&
            ev.state === "attached",
        ),
    );
  const canOpenOriginal =
    active &&
    authorized &&
    !refreshing &&
    !reviewEditing &&
    context.fetchStatus === "idle" &&
    history.isSuccess &&
    history.fetchStatus === "idle";
  const cancelOriginal = useCallback(() => {
    if (!originalRequest.current) return;
    originalRequest.current = null;
    inFlight.current = false;
    setOpening(false);
  }, []);
  // Revoke the old request even if the user switches back before its response arrives.
  useLayoutEffect(
    () => cancelOriginal,
    [
      cancelOriginal,
      canOpenOriginal,
      key,
      currentOrg?.id,
      currentProject?.id,
      c,
      history.data,
      readOnly,
      requestedVersion,
      selectedVersion,
      inspectedId,
      reviewPhase,
    ],
  );
  const savedVersion = selectedVersion && !history.isError ? visibleVersions?.[0] : undefined;
  function flaggedOriginals(packetId: string, version: number) {
    if (!authorized || history.isError) return [];
    const row = visibleVersions?.find(
      (r) =>
        r.id === packetId &&
        r.version === version &&
        r.action_id === actionId &&
        r.organization_id === scope.organizationId &&
        r.project_id === scope.projectId,
    );
    if (!row) return [];
    return row.snapshot.evidence.flatMap((ev, index) =>
      flaggedPhotos.has(photoKey(row, ev))
        ? ["Foto " + (index + 1) + " (" + ev.original_snapshot.sha256.slice(0, 10) + "…)"]
        : [],
    );
  }
  const savedApproval = useQuery({
    queryKey: [...key, "saved-approval", savedVersion?.id, savedVersion?.plan_version_id],
    queryFn: () => {
      if (!savedVersion) throw new WorkOrderRequestError("unavailable");
      return approvalFn({
        data: {
          ...task,
          submissionId: savedVersion.id,
          planVersionId: savedVersion.plan_version_id,
        },
      });
    },
    enabled: canFollowUpFromSavedVersion && active && !!savedVersion,
    retry: false,
    refetchOnWindowFocus: !locked,
    refetchOnReconnect: !locked,
  });
  function inspectSubmission(id: string, origin: HTMLAnchorElement) {
    const details = document.getElementById(evidenceDetailsId + id);
    const summary = details?.querySelector("summary");
    if (!authorized || locked || !(details instanceof HTMLDetailsElement) || !summary) return false;
    details.open = true;
    summary.focus();
    inspectOrigin.current = origin;
    setInspectedId(id);
    return true;
  }

  async function save() {
    if (
      !writable ||
      context.isFetching ||
      reviewClosed ||
      reviewEditing ||
      !c?.basis_hash ||
      !note.trim() ||
      c.gaps?.length ||
      inFlight.current
    )
      return;
    const input = {
      ...task,
      expectedActorId: actorId,
      expectedVersion: c.latest_version,
      basisHash: c.basis_hash,
      note: note.trim(),
    };
    const signature = JSON.stringify(input);
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, requestId: crypto.randomUUID() };
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveFn({ data: { ...input, requestId: attempt.current.requestId } });
      if (!alive.current) return;
      setNote("");
      setUncertain(false);
      attempt.current = undefined;
      setNotice(
        `Afleveringsversion ${saved.version} er gemt. Grundlaget er fastholdt; det er ikke en faglig godkendelse.`,
      );
      await Promise.all([
        cache.invalidateQueries({ queryKey: key }),
        cache.invalidateQueries({ queryKey: ["audit", scope.projectId] }),
      ]);
    } catch (failure) {
      if (!alive.current) return;
      setUncertain(!(failure instanceof WorkOrderRequestError) || failure.code === "unavailable");
      setError(
        failure instanceof Error
          ? failure.message
          : "Afleveringen kunne ikke bekræftes. Prøv samme gemning igen.",
      );
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function openOriginal(id: string, expectedSha256: string) {
    if (!canOpenOriginal || inFlight.current) return;
    const contextKey = [...key, "context"];
    const access = cache.getQueryState(contextKey);
    const packets = cache.getQueryState(historyKey);
    // A query can be invalidated before React commits the corresponding render.
    const current = () =>
      access?.data === c &&
      packets?.data === history.data &&
      [access, packets].every(
        (state) =>
          state?.status === "success" && state.fetchStatus === "idle" && !state.isInvalidated,
      ) &&
      cache.getQueryState(contextKey) === access &&
      cache.getQueryState(historyKey) === packets;
    if (!current()) return;
    const request = Symbol();
    originalRequest.current = request;
    inFlight.current = true;
    setOpening(true);
    setError("");
    try {
      const result = await originalFn({ data: { ...task, id, expectedActorId: actorId } });
      if (originalRequest.current !== request || !current()) return;
      if (!/^[a-f0-9]{64}$/.test(expectedSha256) || result.sha256 !== expectedSha256)
        throw new Error("Originalen svarer ikke til den gemte aflevering. Genindlæs og prøv igen.");
      const link = document.createElement("a");
      link.href = result.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.referrerPolicy = "no-referrer";
      link.click();
    } catch (failure) {
      if (originalRequest.current === request && current())
        setError(failure instanceof Error ? failure.message : "Originalen kunne ikke åbnes.");
    } finally {
      if (originalRequest.current === request) cancelOriginal();
    }
  }
  async function prepareFollowUp(packet: ApprovedFollowUpBasis) {
    if (!authorized || locked || !active || !onFollowUp || inFlight.current) return;
    inFlight.current = true;
    setOpening(true);
    setError("");
    try {
      const page = await historyFn({
        data: {
          ...task,
          beforeVersion: packet.version < 2147483647 ? packet.version + 1 : null,
          pageSize: 1,
        },
      });
      if (!alive.current) return;
      const row = page.items[0];
      if (
        row?.id !== packet.id ||
        row.version !== packet.version ||
        row.snapshot.plan.id !== packet.plan_version_id
      ) {
        setError("Den godkendte plan kunne ikke hentes til opfølgning.");
        return;
      }
      onFollowUp({ ...row.snapshot.plan, action_id: actionId });
    } catch {
      if (alive.current) setError("Den godkendte plan kunne ikke hentes til opfølgning.");
    } finally {
      inFlight.current = false;
      if (alive.current) setOpening(false);
    }
  }
  return (
    <section
      aria-label="Opgavens afleveringsgrundlag"
      className="min-w-0 space-y-4 [overflow-wrap:anywhere]"
    >
      <header>
        <h3 className="text-lg font-semibold">Afleveringsgrundlag</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {selectedVersion
            ? `Du ser den gemte afleveringsversion ${selectedVersion}. Vis alle afleveringsversioner for at arbejde videre med opgaven.`
            : "Fasthold den plan, udførelse og dokumentation, der skal gennemgås. Senere rettelser ændrer ikke de gemte afleveringsversioner."}
        </p>
      </header>
      {(context.isPending || context.isFetching) && (
        <p role="status">Kontrollerer afleveringsgrundlaget…</p>
      )}
      {(context.error || error || history.error) && (
        <p role="alert">{context.error?.message || error || history.error?.message}</p>
      )}
      {notice && <p role="status">{notice}</p>}
      <button
        type="button"
        className={button}
        disabled={busy || opening || uncertain || reviewEditing || context.isFetching}
        onClick={() => void cache.invalidateQueries({ queryKey: key })}
      >
        {selectedVersion ? "Genindlæs afleveringsversion" : "Hent aktuelt grundlag"}
      </button>
      {!selectedVersion && (
        <WorkOrderReviewControls
          scope={task}
          actorId={actorId}
          active={active}
          readOnly={readOnly}
          allowReview={!readOnly || allowReviewInReadOnly}
          parentAuthorized={authorized}
          canCreateReport={canCreateReport}
          disabledByParent={!authorized || !!note || busy || opening || uncertain}
          onEditing={setReviewEditing}
          onPhase={setReviewPhase}
          onInspectSubmission={inspectSubmission}
          flaggedOriginals={flaggedOriginals}
          onOpenCorrection={!readOnly ? onOpenPart : undefined}
          onOpenSubmissionVersion={(version) => {
            if (version === requestedVersion) setShowAllForVersion(undefined);
          }}
          onOpenFollowUpPlan={
            canCreateReport && !readOnly && onOpenPart ? () => onOpenPart("plan") : undefined
          }
          onCreateApprovedFollowUp={
            canCreateReport && !readOnly && onFollowUp ? prepareFollowUp : undefined
          }
        />
      )}
      {authorized && (
        <>
          {writable && (!reviewClosed || !!note) && (
            <div className="space-y-3 rounded-xl border p-4">
              <p className="text-sm">
                Kontrollen kræver en udført og ublokeret opgave med aktuel plan og tildeling, en
                komplet udførelse og mindst én fuldt udfyldt registrering med et verificeret
                originalfoto. Alle aktive dokumentationskoblinger indgår.
              </p>
              {!!c?.gaps?.length && (
                <div>
                  <h4 className="font-medium">Dette mangler før grundlaget kan fastholdes</h4>
                  <ol className="mt-2 space-y-2 text-sm">
                    {WORK_ORDER_PARTS.map((part) => {
                      const gaps = c.gaps?.filter((gap) => gapDestination[gap] === part.id);
                      if (!gaps?.length) return null;
                      return (
                        <li key={part.id} className="rounded-lg border p-3">
                          <h5 className="font-medium">{part.label}</h5>
                          <ul className="mt-1 list-disc space-y-1 pl-5">
                            {gaps.map((gap) => (
                              <li key={gap}>{submissionGapLabels[gap]}</li>
                            ))}
                          </ul>
                          {onOpenPart && (
                            <button
                              type="button"
                              className="block min-h-11 text-left font-medium text-primary underline underline-offset-2 disabled:opacity-50"
                              disabled={requestLocked || context.isFetching}
                              onClick={() => {
                                if (!requestLocked && !context.isFetching) onOpenPart(part.id);
                              }}
                            >
                              Åbn {part.label}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  {(c.gaps.includes("observation_incomplete") ||
                    c.gaps.includes("required_job_card_missing") ||
                    c.gaps.includes("observation_needs_review")) && (
                    <p className="mt-2 text-sm">
                      Se den tilknyttede version under Dokumentation. Hvis du gemmer en rettelse i
                      Feltregistrering, skal den nye version tilknyttes under Dokumentation.
                    </p>
                  )}
                </div>
              )}
              {!c?.gaps?.length && (
                <div className="space-y-1 text-sm">
                  {!context.isFetching && (
                    <p className="font-medium">
                      Grundlaget er klar til at blive gemt som en afleveringsversion.
                    </p>
                  )}
                  <p>
                    Planversion {c?.plan_version} · udførelsesversion {c?.execution_version} ·{" "}
                    {c?.evidence_count} dokumentationskoblinger.
                  </p>
                </div>
              )}
              {c?.context_changed && (
                <p className="text-sm">
                  Grundlaget er ændret siden den seneste afleveringsversion. Den tidligere version
                  er bevaret.
                </p>
              )}
              <label className="block text-sm font-medium">
                Bemærkning til afleveringen
                <textarea
                  className="mt-1 block min-h-24 w-full rounded-xl border bg-background p-3 text-base"
                  maxLength={2000}
                  value={note}
                  disabled={busy || uncertain || reviewEditing || reviewClosed}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              {uncertain && (
                <p role="status" className="text-sm">
                  Gemmesvaret er usikkert. Prøv samme gemning igen for at få kvitteringen uden at
                  oprette en dublet.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={button + " bg-primary text-primary-foreground"}
                  disabled={
                    busy ||
                    opening ||
                    reviewEditing ||
                    reviewClosed ||
                    context.isFetching ||
                    !!c?.gaps?.length ||
                    !note.trim()
                  }
                  onClick={() => void save()}
                >
                  {busy
                    ? "Gemmer…"
                    : uncertain
                      ? "Prøv samme gemning igen"
                      : "Gem afleveringsversion"}
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={busy || opening || reviewEditing}
                  onClick={() => {
                    setNote("");
                    setError("");
                    setUncertain(false);
                    attempt.current = undefined;
                    void cache.invalidateQueries({ queryKey: key });
                  }}
                >
                  Fortryd kladde og genindlæs
                </button>
              </div>
            </div>
          )}
          {history.isPending && <p role="status">Henter afleveringsversioner…</p>}
          {selectedVersion && (
            <button
              type="button"
              className={button}
              disabled={locked}
              onClick={() => setShowAllForVersion(selectedVersion)}
            >
              Vis alle afleveringsversioner
            </button>
          )}
          {history.isSuccess && !visibleVersions?.length && (
            <p className="text-sm text-muted-foreground">
              {selectedVersion
                ? `Afleveringsversion ${selectedVersion} er ikke tilgængelig på opgaven.`
                : "Der er endnu ikke gemt et afleveringsgrundlag for opgaven."}
            </p>
          )}
          {!history.isError &&
            visibleVersions?.map((row) => (
              <article key={row.id} className="space-y-3 rounded-xl border p-4">
                <h4 className="font-semibold">Afleveringsversion {row.version}</h4>
                <p className="text-sm text-muted-foreground">
                  Gemt {new Date(row.created_at).toLocaleString("da-DK")} · Fastholdt grundlag
                </p>
                {canFollowUpFromSavedVersion &&
                  !savedApproval.isError &&
                  savedApproval.data === true &&
                  savedVersion?.id === row.id && (
                    <button
                      type="button"
                      className={button}
                      disabled={locked || context.isFetching || savedApproval.isFetching}
                      onClick={() =>
                        void prepareFollowUp({
                          id: row.id,
                          version: row.version,
                          plan_version_id: row.plan_version_id,
                        })
                      }
                    >
                      Opret opfølgning fra denne aflevering
                    </button>
                  )}
                <p className="whitespace-pre-wrap text-sm">{row.note}</p>
                <p className="text-sm">
                  Planversion {row.snapshot.plan.version} · udførelsesversion{" "}
                  {row.snapshot.execution.binding.version} · {row.snapshot.evidence.length}{" "}
                  dokumentationskoblinger
                </p>
                <details id={evidenceDetailsId + row.id}>
                  <summary
                    className="min-h-11 cursor-pointer py-3 text-sm font-medium"
                    onClick={cancelOriginal}
                  >
                    Se det fastholdte grundlag
                  </summary>
                  <div className="space-y-3 text-sm">
                    <h5 className="font-medium">{row.snapshot.plan.plan.title}</h5>
                    {row.snapshot.caseCustomer && (
                      <p>
                        {row.snapshot.caseCustomer.customerName} · Sag{" "}
                        {row.snapshot.caseCustomer.number}
                        {row.snapshot.caseCustomer.customerReference &&
                          ` · Reference ${row.snapshot.caseCustomer.customerReference}`}
                        {row.snapshot.caseCustomer.contact &&
                          ` · ${row.snapshot.caseCustomer.contact.name}`}
                      </p>
                    )}
                    {row.snapshot.plan.plan.profile && (
                      <p>
                        Metodeprofil ved aflevering ·{" "}
                        {workOrderProfileLabels[row.snapshot.plan.plan.profile]}
                      </p>
                    )}
                    {row.snapshot.plan.plan.plannedMethod && (
                      <p>Planlagt metode ved aflevering · {row.snapshot.plan.plan.plannedMethod}</p>
                    )}
                    <p className="whitespace-pre-wrap">{row.snapshot.plan.plan.instructions}</p>
                    <RequiredJobCards cards={row.snapshot.plan.plan.requiredJobCards} />
                    {row.snapshot.indicatorTarget && (
                      <div>
                        <h5 className="font-medium">Mål ved aflevering</h5>
                        <p>{row.snapshot.indicatorTarget.label}</p>
                        <p>
                          {row.snapshot.indicatorTarget.direction === "at_most"
                            ? "Højst"
                            : "Mindst"}{" "}
                          {row.snapshot.indicatorTarget.value} {row.snapshot.indicatorTarget.unit}
                        </p>
                      </div>
                    )}
                    <p>Planlagt fra: {row.snapshot.plan.plan.plannedStart ?? "Ukendt"}</p>
                    <p>
                      Udført: {row.snapshot.execution.values.actualDate} ·{" "}
                      {row.snapshot.execution.values.method}
                    </p>
                    <p>{row.snapshot.execution.values.coverageDescription}</p>
                    {row.snapshot.execution.values.dataBasis !== "real" && (
                      <p>Eksempel- eller testgrundlag</p>
                    )}
                    <WorkOrderExecutionReference
                      scope={task}
                      actorId={actorId}
                      revisionId={row.execution_revision_id}
                    />
                    {row.snapshot.evidence.map((ev, photoIndex) => (
                      <div key={photoKey(row, ev)} className="space-y-2 border-t pt-3">
                        <h5 className="font-medium">
                          Foto {photoIndex + 1} · {ev.observation_snapshot.template.title} ·
                          registrering version {ev.observation_snapshot.version}
                        </h5>
                        <PhotoSource
                          photo={ev}
                          label={`foto ${photoIndex + 1} i afleveringsversion ${row.version}`}
                          project={
                            projectName ? "Sag · " + projectName : "Sags-id · " + row.project_id
                          }
                          version={row.version}
                          onChoose={cancelOriginal}
                        />
                        <p className="text-muted-foreground">
                          Nødvendige felter er markeret efter jobkortet på tidspunktet for
                          registreringen.
                        </p>
                        <dl>
                          {ev.observation_snapshot.template.fields.map((field) => (
                            <div key={field.key}>
                              <dt className="text-muted-foreground">
                                {field.label}
                                {field.unit && ` (${field.unit})`}
                                {field.required && " · Nødvendigt felt"}
                              </dt>
                              <dd>
                                {typeof ev.observation_snapshot.values[field.key] === "boolean"
                                  ? ev.observation_snapshot.values[field.key]
                                    ? "Ja"
                                    : "Nej"
                                  : (ev.observation_snapshot.values[field.key] ?? "Ukendt")}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <button
                          type="button"
                          className={button}
                          aria-label={`Åbn fastholdt originalfoto ${photoIndex + 1} i afleveringsversion ${row.version} i en ny fane`}
                          disabled={!canOpenOriginal || busy || opening}
                          onClick={() => void openOriginal(ev.id, ev.original_snapshot.sha256)}
                        >
                          Åbn fastholdt originalfoto
                        </button>
                        <PhotoInspectionHint
                          photoKey={photoKey(row, ev)}
                          onFlag={flagPhoto}
                          source={{
                            jobId: row.action_id,
                            version: row.version,
                            sha256: ev.original_snapshot.sha256,
                          }}
                          disabled={
                            busy ||
                            opening ||
                            reviewEditing ||
                            reviewPhase === "approved" ||
                            (savedVersion?.id === row.id && savedApproval.data === true)
                          }
                        />
                      </div>
                    ))}
                    <p className="text-muted-foreground">
                      Originalåbning kontrollerer din aktuelle adgang og filens identitet. En
                      tilbagetrukket kobling giver ikke et nyt original-link.
                    </p>
                  </div>
                </details>
                {!selectedVersion && inspectedId === row.id && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      inspectOrigin.current?.focus();
                      setInspectedId(undefined);
                    }}
                  >
                    Tilbage til faglig gennemgang
                  </button>
                )}
              </article>
            ))}
          {history.hasNextPage && (
            <button
              type="button"
              className={button}
              disabled={history.isFetching || busy}
              onClick={() => void history.fetchNextPage()}
            >
              Vis ældre afleveringsversioner
            </button>
          )}
        </>
      )}
    </section>
  );
}
import type { WorkOrderFollowUpSource } from "@/lib/work-order-plan";
import type { ApprovedFollowUpBasis, WorkOrderCorrectionNote } from "@/lib/work-order-review";
