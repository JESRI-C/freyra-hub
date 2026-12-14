import { expect, it } from "vitest";
import { registeredSource, matchesOriginal } from "../registration-source";
const row = { projectId: "Nord", id: "p1", actionId: "A", sha256: "a".repeat(64) };
const pin = { photo: "p1", actionId: "A", sha256: "A".repeat(64) };
it("accepts a matching register without mutating its source", () => {
  const frozen = Object.freeze(row);
  expect(registeredSource([{ ...row, id: "p2" }, frozen], "Nord", "p1", pin)).toBe(frozen);
  expect(matchesOriginal("Nord", row, { ...row, sha256: pin.sha256 })).toBe(true);
});
it.each(
  [
    [],
    [row, row],
    [{ ...row, projectId: "Syd" }],
    [{ ...row, id: "p2" }],
    [{ ...row, sha256: "b".repeat(64) }],
    [{ ...row, sha256: undefined }],
    [{ ...row, actionId: undefined }],
    [{ ...row, actionId: "B" }],
  ].map((rows) => ({ rows })),
)("rejects ambiguous or changed register %#", ({ rows }) => {
  expect(registeredSource<(typeof rows)[number]>(rows, "Nord", "p1", pin)).toBeUndefined();
});
it.each([
  { projectId: "Syd" },
  { projectId: undefined },
  { id: "p2" },
  { actionId: "B" },
  { actionId: null },
  { sha256: null },
  { sha256: "bad" },
  { sha256: "b".repeat(64) },
  { status: "archived" },
])("rejects original mismatch %#", (delta) => {
  expect(matchesOriginal("Nord", row, { ...row, ...delta })).toBe(false);
});
it("requires a real source, project and a valid checksum when supplied", () => {
  expect(registeredSource([row], "", "p1")).toBeUndefined();
  expect(registeredSource([row], "Nord", "p1", { ...pin, photo: "p2" })).toBeUndefined();
  expect(registeredSource([{ ...row, sha256: "abc" }], "Nord", "p1")).toBeUndefined();
});
it("keeps explicitly unlinked originals separate from job attachments", () => {
  expect(matchesOriginal("Nord", { ...row, actionId: null }, row)).toBe(false);
});
it("legacy project photos still require a matching original project and id", () => {
  const legacy = { id: "p1" };
  expect(registeredSource([legacy], "Nord", "p1")).toBe(legacy);
  expect(matchesOriginal("Nord", legacy, { id: "p1", projectId: "Nord" })).toBe(true);
  expect(matchesOriginal("Nord", legacy, { id: "p1", projectId: "Syd" })).toBe(false);
});
