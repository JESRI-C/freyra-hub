import { readFileSync as read, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { photos } from "./photos.mjs";
import assert from "node:assert/strict";
export const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
export const hash = (b) => createHash("sha256").update(b).digest("hex");
export const hashes = photos.map(hash);
assert.deepEqual(hashes, [
  "23619fde4a22ca605ea8ea4cdc2dba5fa11f6dd15ca857ffda7cfe193bb0fcdc",
  "57807a7636b5e873f3c224fdf412b4da802ba67c6d874afcb1facde43aaf8ee3",
]);
const folder = new URL("../../supabase/migrations/", import.meta.url);
function source(prefix) {
  const names = readdirSync(folder).filter((n) => n.startsWith(prefix));
  assert.equal(names.length, 1);
  return read(new URL(names[0], folder), "utf8");
}
export async function setup(db, before) {
  await db.exec(`
 create role authenticated; create role anon; create role service_role;
 create schema private; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select current_setting('fixture.uid')::uuid$$;
 create table auth.users(id uuid primary key);
 create table organizations(id uuid primary key,name text);
 create table projects(id uuid primary key,organization_id uuid,name text);
 create type project_role as enum('admin','project_manager','editor','field','viewer','external');
 create table project_members(project_id uuid,user_id uuid,role project_role);
 create table organization_memberships(organization_id uuid,user_id uuid,role text);
 create table project_media(id uuid primary key,project_id uuid,sha256 text,uploaded_at timestamptz,storage_bucket text,
   title text,category text,file_path text,mime_type text,photo_point_review jsonb,version text);
 alter table project_media add column captured_at timestamptz, add column lat numeric, add column lng numeric,
   add column source text,add column metadata jsonb,add column original_role text;
 create table field_photo_uploads(id uuid,project_id uuid,storage_path text,received_at timestamptz,
   object_id uuid,object_version text,object_updated_at timestamptz,payload jsonb);
 create table field_photo_receipts(upload_id uuid,project_id uuid,status text,object_id uuid,object_version text,
   object_updated_at timestamptz,sha256 text,size_bytes integer);
 grant select on field_photo_uploads,field_photo_receipts to authenticated;
 ${source("20261117134324").split("CREATE OR REPLACE FUNCTION")[0]}
 create view reviewed_report_media_sources with (security_invoker=true) as
 select s.*,m.photo_point_review,m.version,null::text method,null::date capture_date
 from project_media m join report_media_sources s on s.id=m.id and s.project_id=m.project_id;
 create table audit_events(project_id uuid,event_type text,title text,actor text,source text,entity_type text,entity_id uuid,after_data jsonb);
 grant usage on schema auth,private to authenticated;
 grant select on projects,organizations,project_media,reviewed_report_media_sources,report_media_sources to authenticated;
 grant insert on audit_events to authenticated;
 set timezone='UTC'; set fixture.uid='${id(9)}';
 insert into organizations values('${id(3)}','Intern prøve');
 insert into projects values ('${id(2)}','${id(3)}','Prøvepark Nord'),('${id(20)}','${id(3)}','Anden sag');
 `);
  for (const [n, role] of [
    [9, "project_manager"],
    [10, "editor"],
    [11, "field"],
    [12, "viewer"],
    [13, null],
    [14, "admin"],
  ]) {
    await db.query("insert into auth.users values($1)", [id(n)]);
    if (role) {
      await db.query("insert into organization_memberships values($1,$2,'member')", [id(3), id(n)]);
      await db.query("insert into project_members values($1,$2,$3)", [id(2), id(n), role]);
    }
  }
  const roles = source("20260831064838");
  for (const name of [
    "private.can_read_organization",
    "private.can_manage_organization",
    "private.can_read_project",
    "private.can_write_project",
    "private.can_manage_project",
    "public.is_org_member",
    "public.has_org_role",
    "public.has_project_role",
  ]) {
    const pos = roles.indexOf("create or replace function " + name + "(");
    assert(pos >= 0);
    await db.exec(roles.slice(pos, roles.indexOf("$$;", pos) + 3));
  }
  await db.exec(
    "alter table project_media enable row level security;create policy media_read on project_media for select to authenticated using(private.can_read_project(project_id));",
  );
  for (const [i, digest] of hashes.entries()) {
    await db.query(
      "insert into project_media values ($1,$2,$3,'2026-12-01T10:00:00Z','project-media','Fiktivt foto','field_photo',$4,'image/png',null,null)",
      [id(5 + i), id(2), digest, "N2/p" + (i + 1) + ".png"],
    );
  }
  // p2 has a field receipt rather than a checksum on the media row.
  await db.query(
    "update project_media set sha256=null,source='field_upload',metadata=jsonb_build_object('field_upload_id',id) where id=$1",
    [id(6)],
  );
  await db.query(
    "insert into field_photo_uploads values($1,$2,'N2/p2.png',now(),$3,'1','2026-12-01',$4)",
    [id(6), id(2), id(60), JSON.stringify({ sha256: hashes[1], sizeBytes: photos[1].length })],
  );
  await db.query(
    "insert into field_photo_receipts values($1,$2,'verified',$3,'1','2026-12-01',$4,$5)",
    [id(6), id(2), id(60), hashes[1], photos[1].length],
  );
  for (const prefix of ["20261026150933", "20261026150952", "20261026203728"])
    await db.exec(source(prefix));
  const boundary = source("20261027055753");
  await db.exec(boundary.slice(0, boundary.indexOf("ALTER TABLE public.drone_processing_jobs")));
  const report = source("20261117192044");
  await db.exec(source("20261117123022"));
  await db.exec(
    report.slice(
      report.indexOf("CREATE OR REPLACE FUNCTION public.validate_report_revision_insert"),
    ),
  );
  // Reuse the actual job-card builder and RPC. No assignment groups in this fixture.
  await db.exec(`
 create table work_orders(action_id uuid,project_id uuid);
 create table work_order_access_versions(action_id uuid,user_id uuid,version int,active boolean,can_review boolean);
 create function private.work_order_assignment_access(uuid) returns table(can_read boolean) language sql as $$select false$$;
 create table work_order_lifecycle_versions(id uuid,operation text,status text,review_scope text,action_id uuid,organization_id uuid,project_id uuid,submission_version_id uuid,created_by uuid,created_at timestamptz,reason text);
 create table work_order_submission_versions(id uuid,action_id uuid,organization_id uuid,project_id uuid,created_by uuid,version int,basis_hash text,execution_revision_id uuid,note text,snapshot jsonb);
 grant select on work_order_lifecycle_versions,work_order_submission_versions to authenticated;
 insert into work_orders values('${id(30)}','${id(2)}');
 `);
  for (const [prefix, name] of [
    ["202610291837", "is_work_order_member"],
    ["202610291957", "can_read_work_order"],
  ]) {
    const body = source(prefix),
      pos = body.toLowerCase().indexOf("function private." + name + "(");
    assert(pos >= 0);
    await db.exec(body.slice(body.lastIndexOf("\n", pos) + 1, body.indexOf("$$;", pos) + 3));
  }
  await db.exec(source("20261103064836"));
  const builder = source("20261124083054");
  await db.exec(
    builder.slice(builder.indexOf("create or replace function private.bind_work_order_report()")),
  );
  if (!before) await db.exec(read(new URL("guard.sql", import.meta.url), "utf8"));
  console.log("fixture loaded, original SHA-256", hashes.join(" "));
}
