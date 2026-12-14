// Run from the repository root with Node 24. Supabase, TUS and Zod are simulated.
// No network. Exercise the service and its receipt comparisons directly from source.
import { stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import {
  planningWeek,
  currentPlanningDay,
  plannedOnDay,
} from "../src/lib/manager-work-order-planning.ts";
const read = (p) => readFileSync(p, "utf8");
const body = read("src/services/field-photo-upload-service.ts").split("interface RpcClient")[1];
const parsers = read("src/lib/field-photo-upload.ts").split(
  "export function parseFieldPhotoUpload",
)[1];
const code = stripTypeScriptTypes(
  ("interface RpcClient" + body + "\nfunction parseFieldPhotoUpload" + parsers)
    .replaceAll("export function", "function")
    .replace("export async function", "async function"),
);
const hash = (b) => createHash("sha256").update(b).digest("hex");
const bytes = Buffer.from("synthetic field upload A");
const file = new File([bytes], "a.png", { type: "image/png" });
const payload = {
  originalName: file.name,
  mimeType: file.type,
  sizeBytes: file.size,
  sha256: hash(bytes),
  workOrder: { actionId: "A", organizationId: "park", planVersionId: "plan" },
};
function setup() {
  const s = {
    actor: "Ida",
    mode: "",
    partial: Buffer.alloc(0),
    saved: false,
    sends: 0,
    offsets: [],
    abort: new AbortController(),
  };
  const row = () => ({
    project_id: "park",
    id: "p1",
    created_by: "Ida",
    payload,
    storage_path: "park/field-uploads/p1/original",
    captured_action_id: "A",
    captured_organization_id: "park",
    captured_plan_version_id: "plan",
    received_at: s.saved ? "today" : null,
    object_id: "obj",
    object_version: "1",
    object_updated_at: "today",
  });
  const schema = { parse: (x) => x };
  const deps = {
    FieldPhotoUuid: schema,
    FieldPhotoUploadPayload: schema,
    FieldPhotoUploadSchema: schema,
    FieldPhotoReceiptSchema: schema,
    supabase: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: s.actor }, access_token: "synthetic" } },
        }),
      },
    },
    requireSupabaseUrl: () => "",
    fieldPhotoUploadFailure: () => Error("test"),
    createActorBoundSupabaseClient: () => ({
      rpc: async (name) => {
        if (name === "begin_field_photo_upload") {
          if (s.mode === "earlySwitch") s.actor = "Bo";
          return { data: [row()] };
        }
        assert.equal(name, "finalize_field_photo_upload");
        s.probes = (s.probes ?? 0) + 1;
        if (!s.partial.equals(bytes)) return { error: { code: "P0002" } };
        s.saved = true;
        if (s.mode === "lost") throw Error("lost");
        const r = row();
        if (s.mode === "wrongActor") r.created_by = "Bo";
        if (s.mode === "wrongJob") {
          r.payload = { ...payload, workOrder: { ...payload.workOrder, actionId: "B" } };
          r.captured_action_id = "B";
        }
        return { data: [r] };
      },
    }),
    uploadWithTus: async ({ file, getAccessToken }) => {
      await getAccessToken();
      s.sends++;
      s.offsets.push(s.partial.length);
      const full = Buffer.from(await file.arrayBuffer());
      if (s.mode === "cut") {
        s.partial = full.subarray(0, 7);
        throw Error("offline");
      }
      s.partial = Buffer.concat([s.partial, full.subarray(s.partial.length)]);
    },
    verifyFieldPhoto: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (s.mode === "switch") s.actor = "Bo";
      if (s.mode === "pause") s.abort.abort();
      return {
        upload_id: "p1",
        project_id: "park",
        object_id: "obj",
        object_version: "1",
        object_updated_at: "today",
        sha256: s.mode === "hash" ? "0".repeat(64) : hash(s.partial),
        size_bytes: s.partial.length,
        status: "verified",
      };
    },
  };
  s.run = () =>
    Function(...Object.keys(deps), code + ";return uploadFieldPhoto")(...Object.values(deps))({
      projectId: "park",
      uploadId: "p1",
      expectedActorId: "Ida",
      file,
      payload,
      signal: s.abort.signal,
    });
  return s;
}
for (const mode of ["switch", "pause", "wrongActor", "wrongJob", "hash"])
  test(mode, async () => {
    const s = setup();
    s.mode = mode;
    await assert.rejects(s.run());
    assert.deepEqual(s.partial, bytes);
  });
test("partial transfer, reconstructed client, lost receipt, different account and retry", async () => {
  const s = setup();
  s.mode = "cut";
  await assert.rejects(s.run(), /offline/);
  s.mode = "lost";
  await assert.rejects(s.run(), /lost/);
  assert.equal(s.saved, true);
  s.actor = "Bo";
  await assert.rejects(s.run(), /Sessionen/);
  s.actor = "Ida";
  s.mode = "";
  assert.equal((await s.run()).receipt.sha256, hash(bytes));
  assert.deepEqual(s.offsets, [0, 7]);
  assert.deepEqual(s.partial, bytes);
  assert.equal(s.sends, 2);
});
test("week of job A, Danish midnight and incomplete plans", () => {
  const day = currentPlanningDay(new Date("2026-12-13T23:10:00Z"));
  assert.equal(day, "2026-12-14");
  assert.equal(planningWeek(day)[6], "2026-12-20");
  assert.equal(plannedOnDay({ planned_start: day, planned_end: day }, day), true);
  assert.equal(plannedOnDay({ planned_start: day, planned_end: null }, day), false);
});
test("account changed after begin must not probe finalize", async () => {
  const s = setup();
  s.mode = "earlySwitch";
  await assert.rejects(s.run());
  assert.equal(s.probes ?? 0, 0);
});
import { visitConflicts } from "../src/lib/manager-work-order-planning.ts";
test("overlap, one resource, rescheduling and boundary", () => {
  const a = { id: "A", date: "2026-12-14", person: "Ida", gear: "GPS", start: 540, end: 600 };
  const b = { ...a, id: "B", gear: null },
    c = { ...a, id: "C", person: "Bo" };
  assert.deepEqual(visitConflicts(a, [a, b, c]), [b, c]);
  assert.deepEqual(visitConflicts({ ...a, start: 600, end: 660 }, [b, c]), []);
  assert.deepEqual(visitConflicts({ ...a, date: "2026-12-15" }, [b, c]), []);
  assert.throws(() => visitConflicts({ ...a, end: 540 }, []));
});
