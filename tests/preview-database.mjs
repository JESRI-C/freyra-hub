// Exercise the real preview policy with memory-only Auth and Storage fixtures.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
const { PGlite } = createRequire(import.meta.url)("@electric-sql/pglite");
const n2 = JSON.parse(await readFile(process.env.M3_N2, "utf8"));
const {
  project_id: project,
  upload_id: upload,
  sha256: sha,
  action_id: job,
  evidence_version_id: version,
} = n2.joins[0];
const actor = n2.R01.reviewer_id,
  outsider = "00000000-0000-4000-8000-000000000013";
const checksum = "a".repeat(64);
const migration = await readFile(
  "supabase/migrations/20261212224500_recheck_field_preview.sql",
  "utf8",
);
const check = [];
const db = new PGlite();
const login = "set role authenticated; set fixture.actor='" + actor + "';";
async function probe(label, allowed, sql = "", args = {}) {
  await db.exec("reset role;" + sql + login);
  const values = Object.assign([actor, project, upload, sha, checksum], args);
  const {
    rows: [data],
  } = await db.query(
    "select public.verify_field_preview($1,$2,$3,$4,$5) as visible,(select count(*)::int from storage.objects where bucket_id='field-photo-previews') as files",
    values,
  );
  assert.equal(data.visible, allowed, label);
  assert.equal(data.files, Object.keys(args).length ? 1 : Number(allowed), label + " storage");
  check.push(label);
}
try {
  await db.exec(`
 create role authenticated;create role anon;create role service_role;
 create schema private;create schema auth;create schema storage;
 create function auth.uid() returns uuid language sql stable as $$select current_setting('fixture.actor')::uuid$$;
 create function private.can_read_project(uuid) returns boolean language sql stable as $$select auth.uid()='${actor}' and $1='${project}'$$;
 create function private.can_read_work_order(uuid) returns boolean language sql stable as $$select auth.uid()='${actor}' and $1='${job}'$$;
 create table storage.objects(id uuid,bucket_id text,name text,updated_at timestamptz,version text,archived_at timestamptz);
 create table field_photo_uploads(id uuid,project_id uuid,storage_path text,received_at timestamptz,payload jsonb,object_id uuid,object_version text,object_updated_at timestamptz,captured_action_id uuid);
 create table field_photo_receipts(project_id uuid,upload_id uuid,status text,sha256 text,object_id uuid,object_version text,object_updated_at timestamptz,size_bytes bigint);
 create table field_photo_previews(project_id uuid,upload_id uuid,storage_path text,sha256 text,source_sha256 text,object_id uuid,object_version text,object_updated_at timestamptz);
 create table work_order_evidence_versions(id uuid,evidence_id uuid,project_id uuid,action_id uuid,upload_id uuid,version int,state text,original_snapshot jsonb);
 grant usage on schema private,auth,storage to authenticated;
 grant select on storage.objects,field_photo_previews to authenticated;
 alter table storage.objects enable row level security;
 alter table field_photo_previews enable row level security;
 create policy field_preview_read on field_photo_previews for select to authenticated using(private.can_read_project(project_id));
 create policy legacy on storage.objects for select to authenticated using(bucket_id='field-photo-previews');
 insert into storage.objects values ('${upload}','project-media','${project}/field-uploads/${upload}/original',now(),'1',null),('${version}','field-photo-previews','test.jpg',now(),'2',null);
 insert into field_photo_uploads values ('${upload}','${project}','${project}/field-uploads/${upload}/original',now(),'{"sha256":"${sha}","sizeBytes":100}','${upload}','1',now(),null);
 insert into field_photo_receipts values ('${project}','${upload}','verified','${sha}','${upload}','1',now(),100);
 insert into field_photo_previews values ('${project}','${upload}','test.jpg','${checksum}','${sha}','${version}','2',now());
 ${migration}`);
  await probe("project photo without a task", true);
  await probe("wrong actor during signing", false, "", { 0: outsider });
  await probe("unrelated project", false, "", { 1: outsider });
  await probe("swapped source", false, "", { 3: checksum });
  await probe("swapped preview", false, "", { 4: sha });
  await probe(
    "unauthorised task",
    false,
    `update field_photo_uploads set captured_action_id='${outsider}';`,
  );
  await probe(
    "authorised task and matching original",
    true,
    `update field_photo_uploads set captured_action_id='${job}';
 insert into work_order_evidence_versions values ('${version}','${version}','${project}','${job}','${upload}',1,'attached','{"uploadId":"${upload}","sha256":"${sha}"}');`,
  );
  await probe(
    "receipt differs from upload",
    false,
    `update field_photo_receipts set sha256='${checksum}';`,
  );
  await probe(
    "changed object version",
    false,
    `update field_photo_receipts set sha256='${sha}';update storage.objects set version='2' where id='${upload}';`,
  );
  await probe(
    "archived original",
    false,
    `update storage.objects set version='1',archived_at=now() where id='${upload}';`,
  );
  await probe(
    "restored original",
    true,
    `update storage.objects set archived_at=null where id='${upload}';`,
  );
  await db.exec(`set fixture.actor='${outsider}'`);
  assert.equal((await db.query("select count(*)::int as n from storage.objects")).rows[0].n, 0);
  check.push("no object for outsider");
  await probe(
    "withdrawal despite intact immutable receipt",
    false,
    `insert into work_order_evidence_versions select '${outsider}',evidence_id,project_id,action_id,upload_id,2,'withdrawn',original_snapshot from work_order_evidence_versions;`,
  );
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.verify_field_preview(null,null,null,null,null)"), {
    code: "42501",
  });
  check.push("anonymous rejected");
  await db.exec("reset role");
  const dump = await db.dumpDataDir();
  const copy = new PGlite({ loadDataDir: dump });
  try {
    await copy.exec(login);
    assert.equal((await copy.query("select count(*)::int as n from storage.objects")).rows[0].n, 0);
    await copy.exec("reset role");
    assert.equal(
      (await copy.query("select count(*)::int as n from work_order_evidence_versions")).rows[0].n,
      2,
    );
    assert.equal((await copy.query("select sha256 from field_photo_receipts")).rows[0].sha256, sha);
    check.push("withdrawal, both versions and receipt survive isolated restore");
  } finally {
    await copy.close();
  }
  const log = {
    engine: "local PGlite with simulated Auth and Storage metadata",
    migrationSha256: createHash("sha256").update(migration).digest("hex"),
    check,
  };
  await writeFile(join(process.env.M3_OUTPUT, "preview-checks.json"), JSON.stringify(log, null, 2));
  console.log(log);
} finally {
  await db.close();
}
