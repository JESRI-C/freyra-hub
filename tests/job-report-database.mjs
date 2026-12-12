// Run from the repository root with @electric-sql/pglite in NODE_PATH.
// This is an isolated SQL integration test. Only identity and the project-access
// boundary are fixtures. The report trigger and export function come from migrations.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
const { PGlite } = createRequire(import.meta.url)("@electric-sql/pglite");
const db = new PGlite();
const input = process.env.M3_FIELD;
const out = process.env.M3_OUTPUT || "tmp/report";
const read = (path) => readFile(path, "utf8");
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const hash = (b) => createHash("sha256").update(b).digest("hex");
const [
  leader,
  employee,
  outsider,
  org,
  project,
  action,
  report,
  revision,
  submission,
  review,
  execution,
] = [9, 10, 13, 12, 11, 3, 8, 7, 4, 5, 6].map(id);
const n2 = JSON.parse(await read(process.env.M3_N2));
const history = JSON.parse(await read(join(process.env.M3_HISTORY, "history.json")));
const reference = JSON.parse(await read(join(process.env.M3_HISTORY, "db-report.json")));
const [returned, approved] = history;
// Both source fixtures are read-only. Exclude an ambiguous cross-version history
// from import and keep the isolated v2 export check available.
const conflicts = returned.snapshot.evidence.flatMap((before) => {
  const after = approved.snapshot.evidence.find((item) => item.id === before.id);
  if (!after || JSON.stringify(after) === JSON.stringify(before)) return [];
  return [
    { id: before.id, prior: before.observation_version_id, current: after.observation_version_id },
  ];
});
if (conflicts.length) console.warn("History quarantined. Only v2 is under test.", conflicts);
const packet = approved.snapshot;
const evidence = packet.evidence;
const { R01, P01, observation, point, line } = n2;
assert.equal(n2.synthetic, true);
assert.equal(n2.version, "K01-K02/1.1.0");
assert.equal(R01.actionId, action);
assert.equal(R01.approvedBy, "Lea");
assert.equal(R01.submissionId, submission);
assert.equal(R01.submissionVersion, 2);
assert.equal(R01.reviewId, review);
assert.equal(R01.reportId, report);
assert.equal(R01.basisHash, approved.basis_hash);
assert.equal(Date.parse(R01.approvedAt), Date.parse(approved.created_at));
assert.equal(approved.created_by, leader);
assert.equal(approved.project_id, project);
assert.equal(returned.status, "returned");
assert.equal(approved.status, "approved");
assert.equal(approved.submission_version_id, submission);
assert.equal(approved.action_id, P01.task);
assert.equal(P01.observation_id, observation.id);
assert.equal(R01.observation_id, observation.id);
assert.equal(observation.watercourse_observation_reviews, null);
assert.equal(point.location_source, "manual");
assert.equal(observation.centerline_version_id, line.id);
assert.equal(line.version, 2);
const section = line.segments.find((x) => x.id === R01.segment_id);
assert.deepEqual(
  [section.name, section.fromM, point.station_m, section.toM],
  ["N2", 120, 150, 180],
);
for (const view of [P01, R01, observation, n2.D03]) {
  assert.equal(view.segment_id, point.segment_id);
  assert.equal(view.project_id, n2.project.id);
}
assert.equal(project, n2.project.id);
assert.equal(org, n2.project.organization_id);
assert.equal(org, observation.organization_id);
assert.equal(R01.reportRevisionId, revision);
assert.equal(R01.reviewer_id, leader);
assert.equal(R01.previousSubmissionId, returned.submission_version_id);
function checkLinks(links) {
  assert.equal(links.length, 2);
  assert.equal(new Set(links.map((l) => l.upload_id)).size, 2);
  assert.deepEqual(links.map((l) => l.project_media_id).sort(), [...observation.source_ids].sort());
  for (const [i, e] of evidence.entries()) {
    const link = links.find((l) => l.evidence_version_id === e.id);
    assert.ok(link);
    assert.equal(link.fixture_upload_alias, R01.sources[i].upload_id);
    assert.equal(link.project_media_id, link.upload_id);
    assert.equal(link.project_id, project);
    assert.equal(link.organization_id, org);
    assert.equal(link.action_id, action);
    assert.equal(link.submission_version_id, submission);
    assert.equal(link.observation_version_id, e.observation_version_id);
    assert.equal(link.watercourse_observation_id, observation.id);
    assert.equal(link.report_source_id, "task-original:" + e.id);
    assert.equal(link.sha256, e.original_snapshot.sha256);
    assert.equal(link.coordinates, null);
  }
}
checkLinks(n2.joins);
for (const key of [
  "project_id",
  "organization_id",
  "action_id",
  "upload_id",
  "evidence_version_id",
  "observation_version_id",
  "submission_version_id",
  "report_source_id",
  "sha256",
]) {
  const changed = structuredClone(n2.joins);
  changed[0][key] = id(777);
  assert.throws(() => checkLinks(changed));
}
let originals;
for (const width of [360, 390, 1440]) {
  const proof = JSON.parse(await read(join(input, "bevis-" + width + ".json")));
  assert.equal(proof.controls_equal, true);
  assert.deepEqual(proof.controls, proof.controls_after);
  const [v1, v2] = proof.state.history;
  assert.equal(v1.decision, "returned");
  assert.equal(v1.reason, returned.reason);
  assert.equal(v2.decision, "approved");
  assert.equal(v2.revision, 2);
  assert.equal(v2.job_id, "A");
  assert.equal(v2.time_approved, false);
  assert.equal(proof.state.time.minutes, 25);
  assert.deepEqual(v1.originals, [v2.originals[0]]);
  assert.deepEqual(
    v2.originals.map((e) => e.upload_id),
    ["p1", "p2"],
  );
  originals = v2.originals;
  for (const [i, e] of evidence.entries()) {
    const source = R01.sources[i],
      photo = originals[i];
    assert.equal(e.observation_version_id, R01.registrationId);
    assert.equal(e.observation_snapshot.version, R01.registrationVersion);
    assert.equal(e.observation_snapshot.templateVersionId, R01.templateVersionId);
    assert.equal(e.observation_snapshot.values.result, observation.text);
    assert.equal(source.source_id, "task-original:" + e.id);
    assert.ok(!observation.source_ids.includes(source.source_id));
    assert.equal(source.upload_id, photo.upload_id);
    assert.equal(source.coordinates, null);
    assert.equal(source.captured_at, e.original_snapshot.capturedAt);
    assert.equal(source.photo_sha256, e.original_snapshot.sha256);
    assert.equal(source.photo_sha256, photo.sha256);
    assert.equal(hash(await readFile(join(input, photo.upload_id + ".png"))), photo.sha256);
  }
}
const migration = await read("supabase/migrations/20261124083054_work_customer_case_context.sql");
const bind = migration.slice(
  migration.indexOf("create or replace function private.bind_work_order_report()"),
  migration.indexOf("revoke all on function private.bind_work_order_report()"),
);
const verify = await read("supabase/migrations/20261212220000_verify_job_report_export.sql");
const checks = [];
const check = (value, label) => {
  assert.ok(value, label);
  checks.push(label);
};
try {
  await db.exec(`
 create role authenticated; create role anon; create role service_role;
 create schema auth; create schema private;
 create function auth.uid() returns uuid language sql stable as $$ select current_setting('fixture.actor')::uuid $$;
 create function private.can_write_project(uuid) returns boolean language sql stable as $$ select auth.uid()='${leader}' and $1='${project}' $$;
 create table report_documents(id uuid primary key,organization_id uuid,project_id uuid);
 create table report_revisions(id uuid primary key,report_id uuid,version int,status text,content jsonb,created_by uuid,created_at timestamptz);
 create table work_order_lifecycle_versions(id uuid primary key,organization_id uuid,project_id uuid,action_id uuid,operation text,status text,review_scope text,submission_version_id uuid,created_at timestamptz,created_by uuid,reason text);
 create table work_order_submission_versions(id uuid primary key,organization_id uuid,project_id uuid,action_id uuid,version int,basis_hash text,snapshot jsonb,created_by uuid,created_at timestamptz,execution_revision_id uuid,note text);
 grant usage on schema auth,private to authenticated;
 grant select on all tables in schema public to authenticated;
 grant insert on report_revisions to authenticated;
 insert into report_documents values ('${report}','${org}','${project}');
 insert into work_order_lifecycle_versions values ('${review}','${org}','${project}','${action}','review','approved','execution_and_documentation','${submission}','2026-12-15T11:00Z','${leader}','');
 `);
  await db.query(
    "insert into work_order_submission_versions values ($1,$2,$3,$4,2,$5,$6,$7,'2026-12-15T10:30Z',$8,'Prøvepark Nord')",
    [submission, org, project, action, approved.basis_hash, packet, employee, execution],
  );
  for (const t of [
    "report_documents",
    "report_revisions",
    "work_order_submission_versions",
    "work_order_lifecycle_versions",
  ]) {
    await db.exec(
      `alter table ${t} enable row level security; create policy fixture_read on ${t} for select to authenticated using(auth.uid() in ('${leader}','${employee}'));`,
    );
  }
  await db.exec(`create policy fixture_insert on report_revisions for insert to authenticated with check(created_by=auth.uid());${bind}
 create trigger verified_job before insert on report_revisions for each row execute function private.bind_work_order_report();${verify}`);
  const login = (actor) => db.exec(`set role authenticated; set fixture.actor='${actor}'`);
  const write = async (version, actor = leader) =>
    db.query(
      "insert into report_revisions values ($1,$2,$3,'draft',$4,$5,'2026-12-15T12:00Z') returning *",
      [
        version === 1 ? revision : id(99),
        report,
        version,
        {
          projectName: "Prøvepark Nord",
          organizationName: "Intern test",
          workOrderApproval: { submissionId: submission, actionId: action, reviewId: review },
        },
        actor,
      ],
    );
  await login(employee);
  await assert.rejects(write(1, employee), { code: "42501" });
  checks.push("employee cannot create leader report");
  await login(leader);
  const row = (await write(1)).rows[0];
  check(
    row.content.sources.length === 2 &&
      row.content.sections.filter((s) => s.id.startsWith("job-card:")).length === 1,
    "real trigger binds two originals to one card",
  );
  await assert.rejects(write(2), /immutable/);
  checks.push("immutable revision");
  assert.deepEqual(row.content, reference.content);
  checks.push("same content as dd05528");
  const params = [leader, org, project, report, revision, 1, row.content];
  const call = async (overrides = {}) =>
    (
      await db.query(
        "select public.verify_job_report_export($1,$2,$3,$4,$5,$6,$7) as proof",
        Object.assign([...params], overrides),
      )
    ).rows[0].proof;
  const result = await call();
  check(
    result.reviewer === leader && result.originalCount === 2 && result.submissionId === submission,
    "leader approval and both sources",
  );
  const reject = async (args, label, code = "42501") => {
    await assert.rejects(call(args), { code });
    checks.push(label);
  };
  for (const [i, name] of [
    "actor",
    "organisation",
    "project",
    "report",
    "revision",
    "version",
  ].entries())
    await reject({ [i]: i === 5 ? 2 : id(500) }, "reject wrong " + name);
  await reject(
    {
      6: {
        ...row.content,
        sources: row.content.sources.slice(1),
        sections: row.content.sections.slice(0, 2),
      },
    },
    "reject simultaneous source and section removal",
  );
  await login(employee);
  check((await call({ 0: employee })).reviewId === review, "permitted read under fixture policy");
  await login(outsider);
  await reject({ 0: outsider }, "RLS denies third party");
  await db.exec("set role anon");
  await reject({}, "anonymous denied");
  await db.exec(`reset role; update work_order_lifecycle_versions set created_by='${employee}'`);
  await login(leader);
  await reject({}, "reject self approval");
  await db.exec(
    `reset role; update work_order_lifecycle_versions set created_by='${leader}',status='returned'`,
  );
  await login(leader);
  await reject({}, "reject returned");
  await db.exec(
    `reset role; update work_order_lifecycle_versions set status='approved';update work_order_submission_versions set snapshot=jsonb_set(snapshot,'{evidence,0,original_snapshot,sha256}','"${"d".repeat(64)}"')`,
  );
  await login(leader);
  await reject({}, "reject mismatched packet checksum", "22023");
  await db.exec("reset role");
  await db.query("update work_order_submission_versions set snapshot=$1", [packet]);
  await login(leader);
  assert.deepEqual(await call(), result);
  checks.push("restore fixture and reverify");
  const log = {
    historyImported: false,
    historyConflicts: conflicts,
    historicalApprovalVerified: false,
    engine: "PGlite isolated fixture",
    field: "felt-2.3.0",
    map: n2.version,
    projectIdsMatch: true,
    joins: n2.joins,
    invalidLinksRejected: 9,
    sourceNamespace: "task-original",
    observationApproved: false,
    bind: hash(bind),
    rpc: hash(verify),
    checks,
    approval: result,
    originals,
  };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "db-report.json"), JSON.stringify(row, null, 2));
  await writeFile(join(out, "db-checks.json"), JSON.stringify(log, null, 2));
  console.log(JSON.stringify(log, null, 2));
} finally {
  await db.close();
}
