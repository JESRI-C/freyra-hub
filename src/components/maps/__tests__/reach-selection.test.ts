import { describe, expect, it } from "vitest";
import { matchReachSources } from "../reach-evidence";
import {
  activeObservations,
  initialSelection,
  overlayFor,
  pickLine,
  pickPeriod,
  pickSegment,
  photoPosition,
  validReach,
} from "../reach-selection";
import type { WatercourseVersion } from "@/services/watercourse-geometry";
import type { WatercourseObservation } from "@/services/watercourse-observations";
const scope = { organizationId: "org", projectId: "park", actionId: "A", actorId: "lead" };
const pk = { project_id: "park", organization_id: "org", action_id: "A" };
const line = {
  ...pk,
  id: "L2",
  crs: "EPSG:4326",
  geometry: {
    type: "LineString",
    coordinates: [
      [9.5, 55.7],
      [9.5033, 55.7],
    ],
  },
  segments: [
    { id: "N1", name: "N1", fromM: 0, toM: 120 },
    { id: "N2", name: "N2", fromM: 120, toM: 180 },
  ],
} as unknown as WatercourseVersion;
const o = {
  ...pk,
  id: "o1",
  centerline_version_id: "L2",
  segment_id: "N2",
  created_at: "2026-12-15T10:00:00Z",
  source_ids: ["p1", "p2"],
} as unknown as WatercourseObservation;
const s = {
  ...initialSelection,
  lineId: "L2",
  segmentId: "N2",
  station: "150",
  month: "2026-12",
  source: "p1",
  job: "A",
  observationId: "o1",
};
describe("K01 K02", () => {
  it("binds observations to actor scope, line, segment and date", () =>
    expect(
      activeObservations(
        [
          o,
          { ...o, project_id: "other" },
          { ...o, organization_id: "other" },
          { ...o, centerline_version_id: "L1" },
          { ...o, segment_id: "N1" },
          { ...o, created_at: "2026-11-15" },
        ],
        scope,
        s,
      ),
    ).toEqual([o]));
  it("drops stale IDs on line, segment and month changes", () => {
    expect(pickLine("L1")).toEqual({ ...initialSelection, lineId: "L1" });
    expect(pickSegment(s, "N1")).toEqual({
      ...initialSelection,
      lineId: "L2",
      segmentId: "N1",
      month: "2026-12",
    });
    expect(pickPeriod(s, "2026-11")).toEqual({
      ...initialSelection,
      lineId: "L2",
      segmentId: "N2",
      station: "150",
      month: "2026-11",
    });
  });
  it("validates the geometry before rendering", () => {
    expect(validReach(line)).toBe(true);
    expect(validReach({ ...line, segments: [...line.segments, line.segments[0]] })).toBe(false);
  });
  it("keeps station separate from GPS and handles station zero", () => {
    const a = overlayFor(line, s);
    expect(a.station?.[1]).toBeCloseTo(9.502394, 5);
    expect(a.photo).toBeUndefined();
    expect(overlayFor(line, { ...s, station: "119" }).station).toBeUndefined();
    expect(overlayFor(line, { ...s, station: "", segmentId: "N1" }).station).toBeUndefined();
    expect(overlayFor(line, { ...s, station: "0", segmentId: "N1" }).station).toEqual([55.7, 9.5]);
    expect(photoPosition({ id: "gps", title: "gps", coordinates: { lat: 0, lng: 0 } })).toEqual([
      0, 0,
    ]);
    expect(
      photoPosition({ id: "gps", title: "gps", coordinates: { lat: 91, lng: 10 } }),
    ).toBeUndefined();
  });
});
const photos = o.source_ids.map((id, i) => ({
  id,
  title: id,
  projectId: "park",
  actionId: "A",
  sha256: String(i + 1).repeat(64),
}));
const binding = {
  execution_revision_id: "exec",
  plan_version_id: "plan",
  assignment_version_id: "assignment",
};
const review = {
  ...pk,
  user_id: "lead",
  state: {
    ...pk,
    ...binding,
    id: "review",
    status: "approved",
    review_scope: "execution_and_documentation",
    operation: "review",
    submission_version_id: "v2",
    blocked: false,
  },
  packet: { ...binding, id: "v2", version: 2 },
};
const packet = {
  ...pk,
  id: "v2",
  version: 2,
  ...binding,
  snapshot: {
    ...scope,
    evidence: photos.map((p, i) => ({
      ...pk,
      id: "ev" + i,
      evidence_id: "series" + i,
      version: i === 0 ? 2 : 1,
      upload_id: p.id,
      state: "attached",
      observation_version_id: "reg",
      observation_snapshot: { id: "reg", version: 2 },
      original_snapshot: { uploadId: p.id, sha256: p.sha256 },
    })),
  },
};
const previous = {
  ...packet,
  version: 1,
  id: "v1",
  snapshot: {
    ...packet.snapshot,
    evidence: [
      {
        ...packet.snapshot.evidence[0],
        id: "original",
        version: 1,
        observation_version_id: "reg1",
        observation_snapshot: { id: "reg1", version: 1 },
      },
    ],
  },
};
const run = (r: unknown = review, p = packet, m = photos, past = [previous]) =>
  matchReachSources(
    scope,
    o,
    m,
    r as unknown as Parameters<typeof matchReachSources>[3],
    p as unknown as Parameters<typeof matchReachSources>[4],
    past as unknown as Parameters<typeof matchReachSources>[5],
  );
describe("R01", () => {
  it("keeps a submitted packet separate from approved history and ignores photo order", () => {
    const r = {
      ...review,
      state: { ...review.state, operation: "submit", status: "submitted", review_scope: null },
    };
    const p = structuredClone(packet);
    p.snapshot.evidence.reverse();
    const result = run(r, p, [...photos].reverse());
    expect(result?.matches.map((m) => [m.sourceId, m.evidenceVersion])).toEqual([
      ["task-original:ev0", 2],
      ["task-original:ev1", 1],
    ]);
    expect(result?.approval).toBeNull();
    expect(run()?.approval?.id).toBe("review");
    expect(run({ ...review, state: { ...review.state, status: "submitted" } })).toBeNull();
  });
  it("rejects a rewritten evidence pin even when the new photo has the right SHA-256", () => {
    const before = JSON.stringify(previous);
    for (const delta of [
      { id: "original", version: 1 },
      { id: "original", version: 2 },
      { id: "other", version: 1 },
    ]) {
      const copy = structuredClone(packet);
      Object.assign(copy.snapshot.evidence[0], delta);
      expect(run(review, copy)).toBeNull();
    }
    expect(JSON.stringify(previous)).toBe(before);
  });
  it("allows identical evidence twice and fails closed if earlier versions are absent or mixed", () => {
    const p = structuredClone(packet);
    p.snapshot.evidence[0] = structuredClone(previous.snapshot.evidence[0]);
    expect(run(review, p)?.matches[0].sourceId).toBe("task-original:original");
    expect(run(review, p, photos, [])).toBeNull();
    expect(run(review, p, photos, [{ ...previous, id: "v2" }])).toBeNull();
    expect(run(review, p, photos, [{ ...previous, action_id: "B" }])).toBeNull();
    expect(run(review, p, photos, [{ ...previous, version: 3 }])).toBeNull();
  });
  it("rejects altered registration content, an upload with a new hash and a stale approval", () => {
    const p = structuredClone(packet);
    p.snapshot.evidence[1].observation_snapshot.version = 3;
    expect(run(review, p)).toBeNull();
    const v1 = structuredClone(previous);
    v1.snapshot.evidence[0].original_snapshot.sha256 = "7".repeat(64);
    expect(run(review, packet, photos, [v1])).toBeNull();
    expect(run({ ...review, state: { ...review.state, submission_version_id: "v1" } })).toBeNull();
    expect(run({ ...review, state: { ...review.state, execution_revision_id: "old" } })).toBeNull();
  });
  it("uses evidence version IDs, never the media IDs, in report links", () =>
    expect(run()?.matches.map((m) => m.sourceId)).toEqual([
      "task-original:ev0",
      "task-original:ev1",
    ]));
  it("rejects an old checksum", () =>
    expect(run(review, packet, [photos[0], { ...photos[1], sha256: "3".repeat(64) }])).toBeNull());
  it("rejects partial, duplicate and foreign photos", () => {
    for (const m of [
      [photos[0]],
      [...photos, photos[0]],
      [photos[0], { ...photos[1], actionId: "B" }],
    ])
      expect(run(review, packet, m)).toBeNull();
  });
  it("rejects withdrawn evidence, wrong registration and upload aliases", () => {
    for (const delta of [
      { state: "withdrawn" },
      { observation_version_id: "other" },
      { upload_id: "other" },
      { id: "ev1" },
      { action_id: "B" },
      { project_id: "south" },
    ]) {
      const copy = structuredClone(packet);
      Object.assign(copy.snapshot.evidence[0], delta);
      expect(run(review, copy)).toBeNull();
    }
  });
  it("rejects v1, other reviewers' sessions, another case and a returned submission", () => {
    expect(run(review, { ...packet, id: "v1" })).toBeNull();
    expect(run({ ...review, user_id: "old" })).toBeNull();
    expect(run({ ...review, organization_id: "foreign" })).toBeNull();
    expect(run({ ...review, state: { ...review.state, status: "returned" } })).toBeNull();
  });
});
