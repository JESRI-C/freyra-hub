/** View state only. The project route owns its lifetime. Never store files or review drafts here. */
export type AtlasViewState = {
  source: string;
  search: string;
  watercourse: string;
  date: string;
  section: string;
  lastId: string | null;
  limit: number;
};

type PhotoRef = { id: string; lat?: number | null; lon?: number | null };

export function atlasSelection<T extends PhotoRef>(rows: readonly T[], id: string | null) {
  const index = id === null ? -1 : rows.findIndex((row) => row.id === id);
  const missing = rows.filter((row) => row.lat == null || row.lon == null);
  return {
    index,
    count: rows.length,
    previous: index > 0 ? rows[index - 1]?.id : undefined,
    next: index >= 0 ? rows[index + 1]?.id : undefined,
    missing,
    located: rows.length - missing.length,
    visibleLimit: index < 0 ? 24 : Math.ceil((index + 1) / 24) * 24,
  };
}
