import { along, nearestPointOnLine } from "@turf/turf";
import type { WatercourseObservation } from "@/services/watercourse-observations";
import type { WatercoursePhoto } from "@/services/project-media-service";
import {
  centerlineLength,
  segmentGeometry,
  validateCenterline,
  validateSegments,
  type WatercourseVersion,
} from "@/services/watercourse-geometry";
import type { ReachOverlay } from "@/components/data-foundation/ProjectGeometryMap";

export type Scope = { projectId: string; organizationId: string };
export type Selection = {
  lineId: string;
  segmentId: string;
  month: string;
  source: string;
  observationId: string;
  job: string;
  station: string;
};
export const initialSelection: Selection = {
  lineId: "",
  segmentId: "",
  month: "",
  source: "",
  observationId: "",
  job: "",
  station: "",
};
export function pickLine(lineId: string): Selection {
  return { ...initialSelection, lineId };
}
export function pickSegment(s: Selection, segmentId: string): Selection {
  return { ...pickLine(s.lineId), segmentId, month: s.month };
}
export function pickPeriod(s: Selection, month: string): Selection {
  return { ...pickSegment(s, s.segmentId), month, station: s.station };
}
export function selectAt(line: WatercourseVersion, s: Selection, lng: number, lat: number) {
  const snap = nearestPointOnLine(line.geometry, [lng, lat], { units: "meters" });
  const m = snap.properties.location;
  const seg =
    line.segments.find((v) => m >= v.fromM && m < v.toM) ?? line.segments.find((v) => m === v.toM);
  if (!seg) return pickSegment(s, "");
  return {
    ...(seg.id === s.segmentId ? s : pickSegment(s, seg.id)),
    station: String(Math.max(seg.fromM, Math.min(seg.toM, Math.round(m)))),
  };
}
export function belongsToScope(row: { project_id: string; organization_id: string }, scope: Scope) {
  return row.project_id === scope.projectId && row.organization_id === scope.organizationId;
}
export function validReach(line: WatercourseVersion) {
  try {
    if (line.crs !== "EPSG:4326") return false;
    validateSegments(line.segments, centerlineLength(validateCenterline(line.geometry)));
    return true;
  } catch {
    return false;
  }
}
export function activeObservations(rows: WatercourseObservation[], scope: Scope, s: Selection) {
  return rows.filter(
    (o) =>
      belongsToScope(o, scope) &&
      o.centerline_version_id === s.lineId &&
      o.segment_id === s.segmentId &&
      (!s.month || o.created_at.slice(0, 7) === s.month),
  );
}
export function photoPosition(p?: WatercoursePhoto): [number, number] | undefined {
  const c = p?.coordinates;
  if (
    c &&
    Number.isFinite(c.lat) &&
    Number.isFinite(c.lng) &&
    Math.abs(c.lat) <= 90 &&
    Math.abs(c.lng) <= 180
  )
    return [c.lat, c.lng];
}
export function overlayFor(
  line: WatercourseVersion,
  s: Selection,
  photo?: WatercoursePhoto,
): ReachOverlay {
  const segment = line.segments.find((v) => v.id === s.segmentId);
  const overlay: ReachOverlay = { line: line.geometry };
  if (!segment) return overlay;
  overlay.selected = segmentGeometry(line.geometry, segment);
  overlay.photo = photoPosition(photo);
  const m = Number(s.station);
  if (s.station.trim() !== "" && Number.isFinite(m) && m >= segment.fromM && m <= segment.toM) {
    const [lng, lat] = along(line.geometry, m, { units: "meters" }).geometry.coordinates;
    overlay.station = [lat, lng];
  }
  return overlay;
}
export function reachDestination(
  destination: "handlinger" | "rapporter" | "livekort",
  job: string,
) {
  if (destination === "livekort") return { tab: destination };
  if (!job) throw new Error("Vælg en opgave i projektet.");
  return {
    tab: destination,
    task: job,
    ...(destination === "handlinger" ? { work: "plan" as const, taskList: "tasks" as const } : {}),
  };
}
