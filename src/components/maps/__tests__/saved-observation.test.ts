import { expect, it } from "vitest";
import { resolveSavedObservation as resolve } from "../saved-observation";

const input = {
  project_id: "Nord",
  organization_id: "Test",
  centerline_version_id: "L2",
  segment_id: "N2",
  source_ids: ["p1", "p2"],
  feature_key: "rist",
  kind: "species",
  text: "Usikkert",
  determination_level: "species_suggestion",
};
const receipt = { ...input, created_at: "2026-12-13T04:30:00Z", created_by: "Lea", id: "ny" };
const saved = { input, receipt, reused: false };
const current = {
  projectId: "Nord",
  organizationId: "Test",
  actorId: "Lea",
  lineId: "L2",
  segmentId: "N2",
  source: "p1",
  observationId: "gammel",
  month: "2026-12",
};
it("uses the exact saved id, not the first observation with identical photos and label", () => {
  const old = { ...receipt, id: "gammel" };
  expect(resolve(saved, [old, receipt], current)).toEqual({ id: "ny" });
  expect(resolve(saved, [receipt, old], { ...current, month: "" })).toEqual({ id: "ny" });
  expect(resolve(saved, [old], current)).toBeNull();
  expect(resolve(saved, [receipt, receipt], current)).toBeNull();
  expect(resolve({ ...saved, reused: true }, [receipt], current)).toBeNull();
});
it("keeps a period filter when the saved month differs", () => {
  expect(resolve(saved, [receipt], { ...current, month: "2026-11" })).toEqual({
    outside: "2026-12",
  });
  expect(current.month).toBe("2026-12");
});
it.each([
  { projectId: "Syd" },
  { organizationId: "Ukendt" },
  { actorId: "Ida" },
  { actorId: "" },
  { lineId: "L1" },
  { segmentId: "N1" },
  { source: "p2" },
  { observationId: "ny" },
])("rejects changed map context %#", (change) => {
  expect(resolve(saved, [receipt], { ...current, ...change })).toBeNull();
});
it.each([
  { project_id: "Syd" },
  { organization_id: "Ukendt" },
  { created_by: "Ida" },
  { created_at: "ukendt" },
  { centerline_version_id: "L1" },
  { segment_id: "N1" },
  { source_ids: ["p2", "p1"] },
  { source_ids: ["p1"] },
  { source_ids: ["p1", "p1"] },
  { feature_key: "bro" },
  { text: "Andet" },
  { kind: "water" },
  { determination_level: "observed" },
])("rejects mismatch on receipt or reread %#", (change) => {
  const different = { ...receipt, ...change };
  expect(resolve(saved, [different], current)).toBeNull();
  expect(resolve({ ...saved, receipt: different }, [receipt], current)).toBeNull();
  expect(resolve({ ...saved, receipt: different }, [different], current)).toBeNull();
});
