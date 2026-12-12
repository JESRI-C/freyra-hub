import type { WorkOrderReviewContext } from "@/lib/work-order-review";
import type { SubmissionVersion } from "@/lib/work-order-submission";
import type { WatercoursePhoto } from "@/services/project-media-service";
import type { WatercourseObservation } from "@/services/watercourse-observations";
import type { Scope } from "./reach-selection";

import { validReachHistory } from "./reach-history";

// The SQL report uses the evidence VERSION id. It is not the field upload id.
export function matchReachSources(
  scope: Scope & { actorId: string; actionId: string },
  observation: WatercourseObservation,
  photos: WatercoursePhoto[],
  review: WorkOrderReviewContext,
  packet: SubmissionVersion,
  previous: SubmissionVersion[],
) {
  const state = review.state;
  const approved =
    state?.status === "approved" &&
    state.operation === "review" &&
    state.review_scope === "execution_and_documentation";
  const pending =
    state?.status === "submitted" && state.operation === "submit" && state.review_scope === null;
  const same = (x: { project_id: string; organization_id: string; action_id: string }) =>
    x.project_id === scope.projectId &&
    x.organization_id === scope.organizationId &&
    x.action_id === scope.actionId;
  if (
    !state ||
    !same(review) ||
    !same(state) ||
    !same(packet) ||
    review.user_id !== scope.actorId ||
    (!approved && !pending) ||
    state.blocked ||
    !validReachHistory(packet, previous) ||
    review.packet?.plan_version_id !== packet.plan_version_id ||
    review.packet?.assignment_version_id !== packet.assignment_version_id ||
    state.execution_revision_id !== packet.execution_revision_id ||
    state.assignment_version_id !== packet.assignment_version_id ||
    state.plan_version_id !== packet.plan_version_id ||
    review.packet?.id !== packet.id ||
    state.submission_version_id !== packet.id ||
    review.packet.version !== packet.version ||
    review.packet.execution_revision_id !== packet.execution_revision_id ||
    packet.snapshot.projectId !== scope.projectId ||
    packet.snapshot.organizationId !== scope.organizationId ||
    packet.snapshot.actionId !== scope.actionId ||
    observation.project_id !== scope.projectId ||
    observation.organization_id !== scope.organizationId ||
    !observation.source_ids.length ||
    new Set(observation.source_ids).size !== observation.source_ids.length
  )
    return null;
  const matches = [];
  for (const id of observation.source_ids) {
    const media = photos.filter((p) => p.id === id);
    if (
      media.length !== 1 ||
      media[0].projectId !== scope.projectId ||
      !media[0].sha256 ||
      (media[0].actionId && media[0].actionId !== scope.actionId)
    )
      return null;
    const rows = packet.snapshot.evidence.filter((e) => e.upload_id === id);
    if (rows.length !== 1) return null;
    const e = rows[0],
      original = e.original_snapshot;
    if (
      !same(e) ||
      e.state !== "attached" ||
      original.uploadId !== id ||
      original.sha256 !== media[0].sha256 ||
      !/^([a-f0-9]{64})$/.test(original.sha256) ||
      e.observation_snapshot.id !== e.observation_version_id ||
      (e.execution_revision_id && e.execution_revision_id !== packet.execution_revision_id) ||
      (original.workOrder &&
        (original.workOrder.actionId !== scope.actionId ||
          original.workOrder.organizationId !== scope.organizationId))
    )
      return null;
    matches.push({
      mediaId: id,
      sourceId: "task-original:" + e.id,
      sha256: original.sha256,
      registrationId: e.observation_version_id,
      registrationVersion: e.observation_snapshot.version,
      evidenceVersion: e.version,
    });
  }
  if (new Set(matches.map((m) => m.sourceId)).size !== matches.length) return null;
  return {
    actionId: scope.actionId,
    submissionId: packet.id,
    version: packet.version,
    approval: approved
      ? {
          id: state.id,
          reviewer: state.created_by,
          reviewedAt: state.created_at,
          basisHash: packet.basis_hash,
        }
      : null,
    matches,
  };
}
