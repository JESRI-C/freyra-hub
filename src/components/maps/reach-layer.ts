// Some services cannot cancel transport. Read the Query signal synchronously
// and discard a late result even when the underlying request still completes.
export async function readReachLayer<T>(
  signal: AbortSignal,
  read: () => Promise<T[]>,
): Promise<T[]> {
  signal.throwIfAborted();
  const rows = await read();
  signal.throwIfAborted();
  if (!Array.isArray(rows)) throw new Error("Kortlaget mangler.");
  return rows;
}

export function deniedLayer(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : undefined;
  const status = "status" in error ? error.status : undefined;
  return [code, status].some(
    (value) =>
      value === 401 || value === 403 || value === "401" || value === "403" || value === "42501",
  );
}
