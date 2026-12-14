import type { ProjectMediaItem } from "./platform/media-types";
import type { AtlasPhoto } from "./photo-atlas";

/** View state only. The project route owns its lifetime. Never store files or review drafts here. */
export type AtlasImageView = { id: string; zoom: number; left: number; top: number };
export type AtlasMapView = { lat: number; lng: number; zoom: number };
export type AtlasViewState = {
  actorId?: string;
  projectId: string;
  organizationId: string;
  source: string;
  search: string;
  watercourse: string;
  date: string;
  section: string;
  lastId: string | null;
  photoBasis?: string | null;
  limit: number;
  imageView: AtlasImageView | null;
  mapView: AtlasMapView | null;
  mapOpen: boolean;
  missingOpen: boolean;
  missingLimit: number;
};

// A photo ID can be reused in an updated register. Never restore an inspection by ID alone.
export function atlasPhotoBasis(
  photo: AtlasPhoto,
  checksum: string,
  media: ProjectMediaItem[],
  projectId: string,
  reach?: string,
  subjectPosition?: string,
) {
  const rows = media.filter((item) => item.id === photo.id && item.projectId === projectId);
  return JSON.stringify([
    checksum,
    photo.id,
    photo.sha256,
    photo.watercourse_id,
    photo.watercourse,
    photo.section_id,
    photo.lat,
    photo.lon,
    photo.date,
    photo.time,
    reach || "",
    subjectPosition || "",
    rows.map((item) => [
      item.actionId,
      item.sha256,
      item.status,
      item.capturedAt,
      item.coordinates?.lat,
      item.coordinates?.lng,
      ...[
        "section_id",
        "station_m",
        "evidence_version_id",
        "evidence_version",
        "registration_version",
      ].map((key) => {
        const value = item.metadata?.[key];
        return typeof value === "number" || typeof value === "string" ? value : null;
      }),
    ]),
  ]);
}

type PhotoRef = { id: string; lat?: number | null; lon?: number | null };

export function hasCameraPosition<T extends PhotoRef>(
  photo: T,
): photo is T & { lat: number; lon: number } {
  return (
    photo.lat != null &&
    Number.isFinite(photo.lat) &&
    Math.abs(photo.lat) <= 90 &&
    photo.lon != null &&
    Number.isFinite(photo.lon) &&
    Math.abs(photo.lon) <= 180
  );
}

export function atlasSelection<T extends PhotoRef>(rows: readonly T[], id: string | null) {
  const index = id === null ? -1 : rows.findIndex((row) => row.id === id);
  const missing = rows.filter((row) => !hasCameraPosition(row));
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
