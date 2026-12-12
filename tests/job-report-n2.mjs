// Synthetic contract test. The supplied submission stays unapproved. No import.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { reportTables } from "./report-database-fixture.mjs";
const { PGlite } = createRequire(import.meta.url)("@electric-sql/pglite");
const root = process.env.M3_FELT241;
const out = process.env.M3_OUTPUT;
const digest = (b) => createHash("sha256").update(b).digest("hex");
const input = await readFile(process.env.M3_N2);
assert.equal(digest(input), "c9e92e337151ae936b12ecf7345d020dbe6aee4c004e1a6322eb0682c1312d2f");
const n2 = JSON.parse(input);
const { R01, history, joins, observation } = n2;
assert.equal(n2.version, "K01-K02/1.2.0");
assert.equal(n2.synthetic, true);
assert.equal(R01.canExport, false);
assert.equal(R01.submissionStatus, "submitted");
assert.equal(R01.mode, "projection_only");
assert.equal(observation.watercourse_observation_reviews, null);
for (const [name, sum] of Object.entries(n2.test.inputSha256)) {
  assert.equal(digest(await readFile(join(root, name))), sum);
}
const current = await readFile(join(root, "valid.json"));
const old = await readFile(join(root, "fixture/history.json"));
const prefix = current.indexOf(Buffer.from(',\n  {\n    "version": 2'));
assert.ok(prefix > 0);
assert.deepEqual(current.subarray(0, prefix), old.subarray(0, prefix));
assert.equal(digest(current.subarray(0, prefix)), history.v1PrefixSha256);
const [v1, v2] = JSON.parse(current);
const oldV2 = JSON.parse(old)[1];
assert.equal(v1.status, "returned");
assert.equal(v2.status, "submitted");
assert.equal(v2.submission_version_id, R01.submissionId);
assert.equal(v2.basis_hash, undefined);
assert.equal(v2.created_by, undefined);
assert.equal(R01.reviewId, undefined);
const { project_id: project, organization_id: org, action_id: action } = v2;
assert.equal(project, n2.project.id);
assert.equal(org, n2.project.organization_id);
assert.equal(action, n2.P01.task);
assert.equal(R01.segment_id, n2.point.segment_id);
assert.equal(n2.point.station_m, 150);
assert.equal(n2.point.location_source, "manual");
const referenced = (packet) => {
  const photos = packet.evidence;
  assert.equal(photos.length, 2);
  assert.equal(new Set(photos.map((e) => e.id)).size, 2);
  for (const photo of photos) {
    assert.notEqual(photo.id, history.evidenceVersionId);
    const link = joins.find((l) => l.evidence_version_id === photo.id);
    const ref = R01.sources.find((s) => s.id === "task-original:" + photo.id);
    assert.ok(link && ref);
    assert.equal(link.fixture_upload_alias, photo.upload_id);
    assert.equal(link.upload_id, link.project_media_id);
    assert.equal(link.observation_version_id, R01.registrationId);
    assert.equal(link.watercourse_observation_id, observation.id);
    assert.equal(link.submission_version_id, R01.submissionId);
    assert.equal(link.project_id, project);
    assert.equal(link.organization_id, org);
    assert.equal(link.action_id, action);
    assert.equal(link.report_source_id, ref.id);
    assert.equal(link.registration_version, photo.observation_snapshot.version);
    assert.equal(link.evidence_version, photo.version);
    assert.equal(photo.observation_version_id, link.observation_version_id);
    assert.equal(photo.original_snapshot.sha256, link.sha256);
    assert.equal(ref.checksum, link.sha256);
    assert.equal(ref.position, null);
    assert.ok(observation.source_ids.includes(link.upload_id));
    if (photo.upload_id === "p1") {
      assert.equal(link.upload_id, history.uploadId);
      assert.equal(link.evidence_id, history.evidenceId);
      assert.equal(link.sha256, history.sha256);
      assert.equal(photo.version, history.evidenceVersion + 1);
    }
  }
};
assert.throws(() => referenced(oldV2.snapshot));
referenced(v2.snapshot);
referenced({ ...v2.snapshot, evidence: v2.snapshot.evidence.toReversed() });
const bindSource = await readFile(
  "supabase/migrations/20261124083054_work_customer_case_context.sql",
  "utf8",
);
const bind = bindSource.slice(
  bindSource.indexOf("create or replace function private.bind_work_order_report()"),
  bindSource.indexOf("revoke all on function private.bind_work_order_report()"),
);
const verify = await readFile(
  "supabase/migrations/20261212220000_verify_job_report_export.sql",
  "utf8",
);
const uid = (n) => "33333333-0000-4000-8000-" + String(n).padStart(12, "0");
const [submission, review, execution, revision, report, leader, employee] = [
  304, 305, 306, 307, 308, 309, 310,
].map(uid);
const db = new PGlite();
const checks = [];
try {
  await reportTables(db, { leader, employee, org, project, report }, bind, verify);
  const login = (actor) => db.exec(`set role authenticated;set fixture.actor='${actor}'`);
  const write = (submitted, reviewed, author = leader) =>
    db.query(
      "insert into report_revisions values ($1,$2,1,'draft',$3,$4,'2026-12-15T13:00Z') returning *",
      [
        revision,
        report,
        {
          projectName: "Prøvepark Nord",
          organizationName: "Lokal prøve",
          workOrderApproval: { submissionId: submitted, actionId: action, reviewId: reviewed },
        },
        author,
      ],
    );
  const deny = async (promise, label) => {
    await assert.rejects(promise, { code: "42501" });
    checks.push(label);
  };
  await login(leader);
  await deny(write(R01.submissionId, null), "204 without review cannot create report");
  await deny(write(R01.submissionId, history.reviewId), "v1 return cannot approve 204");
  await deny(write(R01.submissionId, oldV2.id), "old 004 approval cannot approve 204");
  await db.exec("reset role");
  // Make a DIFFERENT local case iteration, never change the projection or import history.
  const synthetic = {
    plan: v2.snapshot.plan,
    execution: v2.snapshot.execution,
    evidence: v2.snapshot.evidence.map((photo) => {
      const link = joins.find((l) => l.evidence_version_id === photo.id);
      return {
        ...photo,
        evidence_id: link.evidence_id,
        upload_id: link.upload_id,
        original_snapshot: { ...photo.original_snapshot, uploadId: link.upload_id },
      };
    }),
  };
  const basis = (
    await db.query("select encode(sha256(convert_to($1::jsonb::text,'UTF8')),'hex') as hash", [
      synthetic,
    ])
  ).rows[0].hash;
  assert.notEqual(basis, oldV2.basis_hash);
  await db.query(
    "insert into work_order_submission_versions values ($1,$2,$3,$4,2,$5,$6,$7,'2026-12-15T11:30Z',$8,'Lokal prøve uden driftsgodkendelse')",
    [submission, org, project, action, basis, synthetic, employee, execution],
  );
  await login(leader);
  await deny(write(submission, review), "present submission with no review fails");
  await db.exec("reset role");
  await db.query(
    "insert into work_order_lifecycle_versions values($1,$2,$3,$4,'review','approved','execution_and_documentation',$5,'2026-12-15T12:15Z',$6,'Simuleret gennemgang ved testleder 33333333-0000-4000-8000-000000000309.')",
    [review, org, project, action, submission, leader],
  );
  await login(leader);
  await deny(write(R01.submissionId, review), "a different approval cannot release 204");
  await login(employee);
  await deny(write(submission, review, employee), "employee cannot issue the report");
  await login(leader);
  const row = (await write(submission, review)).rows[0];
  assert.equal(row.status, "draft");
  const pin = row.content.workOrderApproval;
  assert.equal(pin.basisHash, basis);
  assert.equal(pin.reviewId, review);
  assert.equal(pin.submissionId, submission);
  const sources = row.content.sources;
  assert.deepEqual(
    sources.map((s) => s.id),
    R01.sources.map((s) => s.id),
  );
  for (const source of sources) {
    const ref = R01.sources.find((s) => s.id === source.id);
    assert.equal(source.checksum, ref.checksum);
    assert.equal(source.version, ref.version);
  }
  const card = row.content.sections.find((s) => s.id === "job-card:" + R01.registrationId);
  assert.deepEqual(
    card.sourceIds,
    sources.map((s) => s.id),
  );
  const verifyExport = async (content) =>
    (
      await db.query("select public.verify_job_report_export($1,$2,$3,$4,$5,1,$6) proof", [
        leader,
        org,
        project,
        report,
        revision,
        content,
      ])
    ).rows[0].proof;
  const result = await verifyExport(row.content);
  assert.equal(result.reviewer, leader);
  await deny(
    verifyExport({ ...row.content, workOrderApproval: { ...pin, submissionId: R01.submissionId } }),
    "cannot swap submitted projection into verified export",
  );
  const changed = structuredClone(row.content);
  changed.sources[0].checksum = changed.sources[1].checksum;
  await deny(verifyExport(changed), "crossed photo hashes rejected");
  const log = {
    engine: "isolated PostgreSQL with synthetic local review",
    field: "2.4.1",
    map: n2.version,
    historyImported: false,
    preservedV1: history.v1PrefixSha256,
    rejectedOldV2: true,
    projection: R01.submissionId,
    projectionApproved: false,
    projectionExported: false,
    localSimulation: submission,
    sourceOrder: sources.map((s) => s.id),
    joins: joins.map((j) => ({
      ...j,
      fixture_submission_id: j.submission_version_id,
      submission_version_id: submission,
    })),
    approval: result,
    checks,
  };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "db-report.json"), JSON.stringify(row, null, 2));
  await writeFile(join(out, "db-checks.json"), JSON.stringify(log, null, 2));
  assert.deepEqual(await readFile(join(root, "valid.json")), current);
  console.log(checks);
} finally {
  await db.close();
}
