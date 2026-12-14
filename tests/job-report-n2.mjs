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
  // Only the fresh simulation gets synthetic Storage identities and a local
  // receipt. Neither packet from the field handoff is installed in the DB.
  const originalSql = await readFile(
    "supabase/migrations/20261102090158_work_order_evidence_bindings.sql",
    "utf8",
  );
  const previewSql = await readFile(
    "supabase/migrations/20261212224500_recheck_field_preview.sql",
    "utf8",
  );
  const currentSql = await readFile(
    "supabase/migrations/20261212231500_current_job_export.sql",
    "utf8",
  );
  await db.exec(`
    alter table work_order_lifecycle_versions add column version int default 1, add column blocked boolean default false;
    create schema storage;
    create function private.can_read_project(uuid) returns boolean language sql stable as $$select auth.uid()='${leader}' and $1='${project}'$$;
    create function private.can_read_work_order(uuid) returns boolean language sql stable as $$select auth.uid()='${leader}' and $1='${action}'$$;
    create table storage.objects(id uuid,bucket_id text,name text,updated_at timestamptz,version text,archived_at timestamptz);
    create table field_photo_uploads(id uuid,project_id uuid,storage_path text,received_at timestamptz,payload jsonb,object_id uuid,object_version text,object_updated_at timestamptz,captured_action_id uuid);
    create table field_photo_receipts(project_id uuid,upload_id uuid,status text,sha256 text,object_id uuid,object_version text,object_updated_at timestamptz,size_bytes bigint);
    create table work_order_evidence_versions(id uuid,evidence_id uuid,project_id uuid,action_id uuid,upload_id uuid,version int,state text,original_snapshot jsonb,organization_id uuid,observation_version_id uuid);
    grant select on work_order_evidence_versions to authenticated;
    ${originalSql.slice(originalSql.indexOf("CREATE FUNCTION private.work_order_evidence_original"), originalSql.indexOf("GRANT EXECUTE ON FUNCTION private.work_order_evidence_original")).trim()}
    grant execute on function private.work_order_evidence_original(uuid,uuid,uuid,uuid) to authenticated;
    ${previewSql.slice(0, previewSql.indexOf("create policy field_preview_source_current"))}
    ${currentSql}
  `);
  for (const e of synthetic.evidence) {
    const upload = e.upload_id;
    const fixture = joins.find((j) => j.upload_id === upload).fixture_upload_alias;
    const sizeBytes = (await readFile(join(root, "fixture", fixture + ".png"))).length;
    const storagePath = project + "/field-uploads/" + upload + "/original";
    Object.assign(e.original_snapshot, {
      storagePath,
      objectId: upload,
      objectVersion: "1",
      objectUpdatedAt: "2026-12-15T10:00:00Z",
      sizeBytes,
    });
    await db.query(
      "insert into storage.objects values($1,'project-media',$2,'2026-12-15T10:00Z','1',null)",
      [upload, storagePath],
    );
    await db.query(
      "insert into field_photo_uploads values($1,$2,$3,now(),$4,$1,'1','2026-12-15T10:00Z',$5)",
      [upload, project, storagePath, { sha256: e.original_snapshot.sha256, sizeBytes }, action],
    );
    await db.query(
      "insert into field_photo_receipts values($1,$2,'verified',$3,$2,'1','2026-12-15T10:00Z',$4)",
      [project, upload, e.original_snapshot.sha256, sizeBytes],
    );
    await db.query(
      "insert into work_order_evidence_versions values($1,$2,$3,$4,$5,$6,'attached',$7,$8,$9)",
      [
        e.id,
        e.evidence_id,
        project,
        action,
        upload,
        e.version,
        e.original_snapshot,
        org,
        e.observation_version_id,
      ],
    );
  }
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
  assert.equal(result.actor, leader);
  assert.equal(result.basisHash, basis);
  for (const [label, change] of [
    [
      "newer returned review",
      `insert into work_order_lifecycle_versions select '${uid(390)}',organization_id,project_id,action_id,operation,'returned',review_scope,submission_version_id,created_at,created_by,reason,2,false from work_order_lifecycle_versions`,
    ],
    [
      "later withdrawal despite intact upload",
      `insert into work_order_evidence_versions select '${uid(391)}',evidence_id,project_id,action_id,upload_id,version+1,'withdrawn',original_snapshot,organization_id,observation_version_id from work_order_evidence_versions limit 1`,
    ],
    ["missing original receipt", "delete from field_photo_receipts"],
    ["archived original", "update storage.objects set archived_at=now()"],
    ["changed storage generation", "update storage.objects set version='2'"],
    ["relabelled as approved report", "update report_revisions set status='approved'"],
    [
      "same hash but changed snapshot",
      "update work_order_submission_versions set snapshot=snapshot-'plan'",
    ],
    ["wrong registration", "update work_order_evidence_versions set observation_version_id=null"],
    ["blocked job", "update work_order_lifecycle_versions set blocked=true"],
    ["same job reopened", "update work_order_lifecycle_versions set status='reopened'"],
  ]) {
    await db.exec("reset role;begin;" + change);
    await login(leader);
    await deny(verifyExport(row.content), label);
    await db.exec("rollback");
    await login(leader);
    assert.deepEqual(await verifyExport(row.content), result);
  }
  await login(employee);
  await deny(verifyExport(row.content), "account changed after preparation");
  await login(leader);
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
