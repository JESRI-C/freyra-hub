import { hashKey } from "@tanstack/react-query";
import type { SubmissionVersion } from "@/lib/work-order-submission";

// Check the immutable versions across the entire action, oldest first, without
// changing server order. A later submission can legitimately reuse an unchanged pin.
export function validReachHistory(current: SubmissionVersion, previous: SubmissionVersion[]) {
  if (previous.length + 1 !== current.version) return false;
  const packets = [...previous, current].sort((a, b) => a.version - b.version);
  const versions = new Map<string, string>();
  const series = new Map<string, { version: number; id: string }>();
  const media = new Map<string, string>();
  const registrations = new Map<string, string>();
  const ids = new Set<string>();
  function fixed(map: Map<string, string>, id: string, value: string) {
    if (!id || !value || (map.has(id) && map.get(id) !== value)) return false;
    map.set(id, value);
    return true;
  }
  for (const [index, p] of packets.entries()) {
    if (
      !p.id ||
      ids.has(p.id) ||
      p.version !== index + 1 ||
      p.action_id !== current.action_id ||
      p.project_id !== current.project_id ||
      p.organization_id !== current.organization_id ||
      p.snapshot.actionId !== p.action_id ||
      p.snapshot.projectId !== p.project_id ||
      p.snapshot.organizationId !== p.organization_id ||
      !p.snapshot.evidence.length
    )
      return false;
    ids.add(p.id);
    const inPacket = new Set<string>();
    for (const e of p.snapshot.evidence) {
      if (
        !e.evidence_id ||
        !Number.isInteger(e.version) ||
        e.version < 1 ||
        e.action_id !== p.action_id ||
        e.project_id !== p.project_id ||
        e.organization_id !== p.organization_id ||
        e.state !== "attached" ||
        e.observation_snapshot.id !== e.observation_version_id ||
        e.original_snapshot.uploadId !== e.upload_id ||
        inPacket.has(e.evidence_id) ||
        !fixed(versions, e.id, hashKey([e])) ||
        !fixed(registrations, e.observation_version_id, hashKey([e.observation_snapshot])) ||
        !fixed(media, e.upload_id, e.original_snapshot.sha256)
      )
        return false;
      const last = series.get(e.evidence_id);
      if (last && (e.version < last.version || (e.version === last.version && e.id !== last.id)))
        return false;
      series.set(e.evidence_id, { version: e.version, id: e.id });
      inPacket.add(e.evidence_id);
    }
  }
  return true;
}
