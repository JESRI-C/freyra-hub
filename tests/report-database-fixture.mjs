// Minimal disposable PostgreSQL schema. No live identities, API keys or services.
export async function reportTables(db, { leader, employee, org, project, report }, bind, verify) {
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
 `);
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
}
