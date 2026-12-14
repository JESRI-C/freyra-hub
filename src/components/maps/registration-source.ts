type Reference = {
  id: string;
  projectId?: string;
  sha256?: string | null;
  actionId?: string | null;
};
export type MapPhoto = {
  photo: string;
  sha256?: string | null;
  actionId?: string | null;
};

function matches(expected: Omit<Reference, "id">, actual: Reference) {
  return (
    (expected.actionId === undefined || expected.actionId === actual.actionId) &&
    (expected.sha256 === undefined ||
      (expected.sha256 === null && actual.sha256 === null) ||
      (!!expected.sha256 &&
        /^[a-f0-9]{64}$/i.test(expected.sha256) &&
        expected.sha256.toLowerCase() === actual.sha256?.toLowerCase()))
  );
}

// Legacy categories can lack a checksum and job reference. Never drop a
// reference that was actually present when the photo was selected.
export function registeredSource<T extends Reference>(
  rows: readonly T[],
  projectId: string,
  id: string,
  place?: MapPhoto,
) {
  const hits = rows.filter((row) => row.id === id);
  if (!id || !projectId || hits.length !== 1) return;
  const row = hits[0];
  if (row.projectId !== undefined && row.projectId !== projectId) return;
  if (place && (place.photo !== id || !matches(place, row))) return;
  if (row.sha256 != null && !/^[a-f0-9]{64}$/i.test(row.sha256)) return;
  return row;
}

export function matchesOriginal(
  projectId: string,
  row: Reference,
  original: Reference & { status?: string },
) {
  return (
    !!projectId &&
    !!row.id &&
    row.id === original.id &&
    (row.projectId === undefined || row.projectId === projectId) &&
    original.projectId === projectId &&
    original.status !== "archived" &&
    matches(row, original)
  );
}
