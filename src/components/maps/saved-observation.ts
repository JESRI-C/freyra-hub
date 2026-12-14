type Details = {
  project_id: string;
  organization_id: string;
  centerline_version_id: string;
  segment_id: string;
  source_ids: string[];
  feature_key: string;
  kind: string;
  text: string;
  determination_level: string;
};
type RecordRow = Details & { id: string; created_by: string; created_at: string };
export type SavedObservation = { input: Details; receipt: RecordRow; reused: boolean };
export type ReturnAction = { message: string; show?: () => void };

function sameDetails(row: RecordRow, input: Details) {
  return (
    row.project_id === input.project_id &&
    row.organization_id === input.organization_id &&
    row.centerline_version_id === input.centerline_version_id &&
    row.segment_id === input.segment_id &&
    row.kind === input.kind &&
    row.feature_key === input.feature_key &&
    row.text === input.text &&
    row.determination_level === input.determination_level &&
    Array.isArray(row.source_ids) &&
    row.source_ids.length === input.source_ids.length &&
    row.source_ids.every((id, i) => id === input.source_ids[i])
  );
}

// A receipt alone is not a map source. Use the authorized list after refresh.
// Never choose by name, photograph or list position.
export function resolveSavedObservation(
  { input, receipt, reused }: SavedObservation,
  rows: readonly RecordRow[],
  current: {
    actorId: string;
    projectId: string;
    organizationId: string;
    lineId: string;
    segmentId: string;
    source: string;
    month: string;
    observationId: string;
  },
) {
  if (
    reused ||
    !receipt?.id ||
    !current.actorId ||
    receipt.id === current.observationId ||
    current.projectId !== input.project_id ||
    current.organizationId !== input.organization_id ||
    current.lineId !== input.centerline_version_id ||
    current.segmentId !== input.segment_id ||
    !current.source ||
    current.source !== input.source_ids[0] ||
    new Set(input.source_ids).size !== input.source_ids.length ||
    receipt.created_by !== current.actorId ||
    !sameDetails(receipt, input)
  )
    return null;
  const found = rows.filter((row) => row.id === receipt.id);
  if (found.length !== 1) return null;
  const [row] = found;
  if (
    row.created_by !== current.actorId ||
    row.created_at !== receipt.created_at ||
    !Number.isFinite(Date.parse(row.created_at)) ||
    !/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(row.created_at) ||
    !sameDetails(row, input)
  )
    return null;
  const month = row.created_at.slice(0, 7);
  return current.month && current.month !== month ? { outside: month } : { id: row.id };
}
