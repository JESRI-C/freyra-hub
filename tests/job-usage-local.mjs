// Run from the app root with PGLITE_ROOT pointing at a directory containing @electric-sql/pglite.
// No URLs, credentials or running database needed. The identity and surrounding project tables
// are fixtures. The customer commands, time, material, booking and custody code are migrations.
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const require = createRequire(resolve(process.env.PGLITE_ROOT ?? ".", "package.json"));
const { PGlite } = require("@electric-sql/pglite");
const { btree_gist } = require("@electric-sql/pglite/contrib/btree_gist");
const db = new PGlite({ extensions: { btree_gist } });
const directory = "supabase/migrations";
const migration = (prefix) => {
  const name = readdirSync(directory).find((n) => n.startsWith(prefix + "_"));
  assert.ok(name, prefix);
  return readFileSync(resolve(directory, name), "utf8");
};
const [org, manager, field, other, A, B, tool, booking] = Array.from({ length: 8 }, () =>
  randomUUID(),
);
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const call = async (name, ...args) =>
  (
    await query(
      "select public." + name + "(" + args.map((_, i) => "$" + (i + 1)).join(",") + ") result",
      args,
    )
  )[0].result;
const login = async (actor) =>
  db.exec("set role authenticated; set request.jwt.claim.sub='" + actor + "'");
const deny = async (fn, code = "42501") => assert.rejects(fn, (e) => e.code === code);
const command = (operation, payload) =>
  call("command_work_customers", org, manager, randomUUID(), operation, JSON.stringify(payload));
const read = (operation, payload, actor = manager) =>
  call("query_work_customers", org, actor, operation, JSON.stringify(payload));
const list = async (search) =>
  (await read("list", { search, offset: 0, includeArchived: false })).rows;
const baseline = process.argv.includes("--baseline");
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private; create schema auth; create schema extensions;
    grant usage on schema private,auth to authenticated;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${manager}'),('${field}'),('${other}');
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;
    create table public.organizations(id uuid primary key);
    insert into organizations values ('${org}');
    create table public.organization_memberships(organization_id uuid,user_id uuid,role text);
    insert into organization_memberships values ('${org}','${manager}','admin'),('${org}','${field}','member');
    create table public.projects(id uuid primary key,organization_id uuid,name text,description text,location_name text,project_type text,status text,country text,unique(id,organization_id));
    create table public.project_members(project_id uuid,user_id uuid,role text,invited_by uuid,primary key(project_id,user_id));
    create table public.profiles(id uuid,full_name text,email text);
    create table public.actions(id uuid primary key, project_id uuid,title text, action_type text);
    create table public.work_orders(action_id uuid,organization_id uuid,project_id uuid,primary key(action_id,organization_id,project_id));
    create table public.work_order_plan_versions(action_id uuid,organization_id uuid,project_id uuid,version integer,plan jsonb);
    create table public.work_order_lifecycle_versions(action_id uuid,organization_id uuid,project_id uuid,version integer,status text);
    grant select on all tables in schema public to authenticated;
    create function private.can_read_organization(uuid) returns boolean language sql stable as $$select $1='${org}' and auth.uid() in ('${manager}','${field}')$$;
    create function private.can_manage_organization(uuid) returns boolean language sql stable as $$select $1='${org}' and auth.uid()='${manager}'$$;
    create function private.can_manage_project(uuid) returns boolean language sql stable as $$select auth.uid()='${manager}' and exists (select 1 from public.projects where id=$1 and name <> 'Skjult')$$;
    create function private.can_read_project(uuid) returns boolean language sql stable as $$select private.can_manage_project($1)$$;
    create function private.can_write_project(uuid) returns boolean language sql stable as $$select private.can_manage_project($1)$$;
    create function private.can_execute_work_order(uuid) returns boolean language sql stable as $$select $1 in ('${A}','${B}') and auth.uid() in ('${manager}','${field}')$$;
    create function private.can_read_work_order(uuid) returns boolean language sql stable as $$select private.can_execute_work_order($1)$$;
  `);
  await db.exec(migration("20261124083054").split("-- Bind case/customer/contact")[0]);
  for (const prefix of [
    "20261124211342",
    "20261103075400",
    "20261103080030",
    "20261103081849",
    "20261103085753",
    "20261103090958",
    "20261103150043",
    "20261103102219",
    "20261117140948",
  ]) {
    await db.exec(migration(prefix));
  }
  if (!baseline) await db.exec(migration("20261212221005"));
  await login(manager);
  const customerId = (
    await command("save_customer", {
      customerId: null,
      expectedVersion: 0,
      data: {
        name: "Prøvepark Nord",
        registrationNumber: "DEMO-801",
        address: "",
        postalCode: "",
        city: "",
        country: "Danmark",
        archived: false,
      },
    })
  ).id;
  const contactId = (
    await command("save_contact", {
      customerId,
      contactId: null,
      expectedVersion: 0,
      data: {
        name: "Testkontakt Nord",
        title: "Koordinator",
        email: "test@example.invalid",
        phone: "",
        archived: false,
      },
    })
  ).id;
  const createCase = (title, customerReference) =>
    command("create_case", {
      customerId,
      contactId,
      title,
      description: "",
      location: "Prøvebro",
      customerReference,
    });
  const project = (await createCase("Eftersyn ved prøvebroen", "GAMMEL-REF")).id;
  await createCase("Skjult", "SKJULT-99");
  await command("save_reference", {
    projectId: project,
    expectedVersion: 1,
    customerReference: "NORD-2026",
  });
  await db.exec(`reset role;
    insert into actions values ('${A}','${project}','Kontrollér udløbet','inspection'), ('${B}','${project}','Efterse brodækket','maintenance');
    insert into work_orders select id,'${org}',project_id from actions;
    insert into work_order_plan_versions values ('${A}','${org}','${project}',1,'{"estimatedHours":5}'),('${A}','${org}','${project}',2,'{"estimatedHours":1.33}');
    set role authenticated;`);
  for (const actionId of [A, B]) {
    const context = await read("job", { projectId: project, actionId });
    assert.equal(context.actionId, actionId);
    assert.equal(context.binding.contactId, contactId);
    assert.equal(context.binding.contact.name, "Testkontakt Nord");
    assert.equal(context.binding.customerReference, "NORD-2026");
  }
  await deny(() => read("job", { projectId: randomUUID(), actionId: B }));
  assert.equal((await list("Prøvepark")).length, 1);
  assert.equal((await list("GAMMEL-REF")).length, 0);
  assert.equal((await list("SKJULT-99")).length, 0);
  const found = await list("nord-2026");
  console.log(
    "P05 · Kontakt på A og B, historisk og skjult reference udeladt. Fund via aktuel reference:",
    found.length,
  );
  if (baseline) {
    const columns = await query(
      "select column_name from information_schema.columns where table_name='work_order_time_versions' and column_name='break_minutes'",
    );
    console.log(
      "P06 · Pausefelt:",
      columns.length,
      "· Afvisning og afstemning:",
      (
        await query(
          "select to_regclass('public.work_order_time_rejections') as afvisning,to_regprocedure('public.get_work_order_usage(uuid,uuid,uuid)') as udtraek",
        )
      )[0],
    );
  }
  // Evaluate the actual attachment table, guard and picker. No upload or storage connector.
  await db.exec(`reset role;
    create schema storage;
    create table storage.objects(id uuid,bucket_id text,name text,updated_at timestamptz,version text,archived_at timestamptz,is_delete_marker boolean);
    create table public.field_job_versions(id uuid,action_id uuid,organization_id uuid,project_id uuid,status text,version integer,template_version_id uuid,values jsonb,created_at timestamptz,created_by uuid);
    create table public.field_job_template_versions(id uuid,definition jsonb);
    create table public.work_order_execution_bindings(workspace_entry_id uuid,action_id uuid,organization_id uuid,project_id uuid);
    create table public.field_photo_receipts(upload_id uuid,project_id uuid,object_id uuid,object_version text,object_updated_at timestamptz,sha256 text,size_bytes bigint,status text);
    create table public.field_photo_uploads(id uuid,project_id uuid,object_id uuid,object_version text,object_updated_at timestamptz,received_at timestamptz,storage_path text,payload jsonb);
    grant select on public.field_job_versions,public.field_job_template_versions,public.field_photo_receipts,public.field_photo_uploads to authenticated;
    create function private.can_contribute_project(uuid) returns boolean language sql stable as $$select $1='${project}' and auth.uid() in ('${manager}','${field}')$$;
  `);
  await db.exec(
    migration("20261102090158").split("CREATE FUNCTION private.audit_work_order_evidence")[0],
  );
  const capture = migration("20261104064006");
  await db.exec(
    capture.slice(
      capture.indexOf("CREATE OR REPLACE FUNCTION public.list_work_order_evidence_sources"),
      capture.indexOf("CREATE FUNCTION private.work_order_photo_capture_access"),
    ),
  );
  if (!baseline) await db.exec(migration("20261212221007"));
  const photos = [];
  for (const [job, title] of [
    [A, "Udløb"],
    [B, "Brodæk"],
    [null, "Fælles"],
  ]) {
    const photoId = randomUUID(),
      observationId = randomUUID(),
      templateId = randomUUID();
    const pin = job
      ? {
          workOrder: {
            schema: "freyra.field-photo-work-order/v1",
            organizationId: org,
            actionId: job,
            planVersionId: null,
          },
        }
      : {};
    const payload = { ...pin, title, sha256: "a".repeat(64), sizeBytes: 12 };
    const path = project + "/field-uploads/" + photoId + "/original";
    await db.exec(`
      insert into storage.objects values ('${photoId}','project-media','${path}',now(),'1',null,false);
      insert into public.field_photo_uploads values ('${photoId}','${project}','${photoId}','1',now(),now(),'${path}','${JSON.stringify(payload)}');
      insert into public.field_photo_receipts values ('${photoId}','${project}','${photoId}','1',now(),'${payload.sha256}',12,'verified');`);
    if (job)
      await db.exec(`
      insert into public.field_job_template_versions values ('${templateId}','{"title":"${title}"}');
      insert into public.field_job_versions values ('${observationId}','${job}','${org}','${project}','recorded',1,'${templateId}','{"checked":true}',now(),'${field}');`);
    photos.push({ job, photoId, observationId });
  }
  await login(field);
  const sources = async (job) =>
    (
      await query(
        "select * from public.list_work_order_evidence_sources($1,$2,$3,'photo',null,20)",
        [job, org, project],
      )
    )
      .map((item) => item.label)
      .sort();
  const attach = (job, photo, obs = job) =>
    query(
      "insert into public.work_order_evidence_versions(evidence_id,action_id,organization_id,project_id,version,observation_version_id,upload_id,state,reason,observation_snapshot,original_snapshot,request_id) values(gen_random_uuid(),$1,$2,$3,1,$4,$5,'attached','Prøve','{}','{}',gen_random_uuid()) returning *",
      [photos[job].job, org, project, photos[obs].observationId, photos[photo].photoId],
    );
  const aSources = await sources(A);
  console.log("P05 · Valgbare bilag på A:", aSources.join(", "));
  if (baseline) {
    console.log("P05 · Bilag fra B kunne tilknyttes A:", (await attach(0, 1)).length === 1);
  } else {
    assert.deepEqual(aSources, ["Fælles", "Udløb"]);
    assert.deepEqual(await sources(B), ["Brodæk", "Fælles"]);
    await deny(() => attach(0, 1), "23514");
    await deny(() => attach(1, 0), "23514");
    await deny(() => attach(0, 0, 1), "22023");
    const a = await attach(0, 0),
      b = await attach(1, 1);
    assert.equal(a[0].original_snapshot.workOrder.actionId, A);
    assert.equal(b[0].original_snapshot.workOrder.actionId, B);
    assert.equal(a[0].observation_snapshot.template.title, "Udløb");
    assert.equal(b[0].observation_snapshot.template.title, "Brodæk");
    assert.equal((await attach(0, 2))[0].original_snapshot.workOrder, undefined);
    await login(other);
    await deny(() => sources(A));
    console.log(
      "P05 OK · Begge jobs har hvert sit bilag og jobkort. Fælles sagsfoto tilladt, fejltilknytning afvist.",
    );
  }
  await login(manager);
  assert.equal(found.length, 1, "Aktuel reference skal finde kunden");
  assert.equal(found[0].matchedCase.projectId, project);
  assert.equal(found[0].matchedCase.customerReference, "NORD-2026");
  assert.equal((await list("DEMO-801"))[0].id, customerId);
  assert.equal((await list("Nord"))[0].id, customerId);
  await login(other);
  await deny(() => read("job", { projectId: project, actionId: B }, other));
  await login(manager);
  // Exercise the current status trigger for draft -> planned -> assigned, independently of billing.
  await db.exec(`reset role;
    alter table public.work_order_plan_versions add column id uuid default gen_random_uuid();
    create table public.work_order_assignment_versions(id uuid,action_id uuid,version integer,mode text,source_group_id uuid,claimed_by uuid,candidate_user_ids uuid[]);
    create table public.work_order_group_versions(group_id uuid,version integer,active boolean,member_ids uuid[]);
    alter table public.work_order_execution_bindings add column version integer,add column documentation_gaps text[],add column actual_start date,add column actual_method text,add column coverage text,add column plan_version_id uuid,add column assignment_version_id uuid;
    alter table public.work_order_lifecycle_versions add column id uuid default gen_random_uuid(),
      add column created_by uuid default auth.uid(),add column request_values jsonb,add column operation text,add column reason text,
      add column plan_version_id uuid,add column assignment_version_id uuid,add column execution_revision_id uuid,
      add column started_at timestamptz,add column started_source text,add column started_by_id uuid,add column created_at timestamptz,
      add column blocked boolean,add column block_reason text,add column block_owner_id uuid,add column block_next_action text,
      add column block_due_date date,add column submission_version_id uuid,add column review_scope text;
    create function private.can_review_work_order(uuid) returns boolean language sql stable as $$select private.can_execute_work_order($1)$$;
    grant insert on public.work_order_lifecycle_versions to authenticated;
    insert into public.project_members values ('${project}','${field}','field','${manager}');
  `);
  const lifecycle = migration("20261029203920"),
    reviewSql = migration("20261102213116");
  const part = (sql, start, stop) => {
    const from = sql.indexOf(start),
      to = sql.indexOf(stop, from + 1);
    assert.ok(from >= 0 && to > from, start);
    return sql.slice(from, to);
  };
  await db.exec(
    part(
      lifecycle,
      "CREATE FUNCTION private.work_order_lifecycle_basis",
      "CREATE FUNCTION private.normalize_work_order_lifecycle_request",
    ),
  );
  await db.exec(
    part(
      reviewSql,
      "CREATE FUNCTION private.normalize_work_order_lifecycle_base_request",
      "CREATE OR REPLACE FUNCTION private.build_work_order_submission",
    ),
  );
  await db.exec(
    part(
      reviewSql,
      "CREATE OR REPLACE FUNCTION private.guard_work_order_lifecycle",
      "CREATE OR REPLACE FUNCTION public.mutate_work_order_lifecycle",
    ),
  );
  await db.exec(
    "create trigger work_order_lifecycle_guard before insert on public.work_order_lifecycle_versions for each row execute function private.guard_work_order_lifecycle()",
  );
  const transition = async (job, target, version) => {
    const basis = (await query("select private.work_order_lifecycle_basis($1) basis", [job]))[0]
      .basis;
    const { planVersionId, assignmentVersionId, executionRevisionId } = basis;
    return query(
      "insert into public.work_order_lifecycle_versions(action_id,organization_id,project_id,version,request_values) values($1,$2,$3,$4,$5) returning status",
      [
        job,
        org,
        project,
        version,
        JSON.stringify({
          operation: "transition",
          targetStatus: target,
          planVersionId,
          assignmentVersionId,
          executionRevisionId,
        }),
      ],
    );
  };
  await login(manager);
  for (const [job, profile] of [
    [A, "watercourse"],
    [B, "construction"],
  ]) {
    assert.equal((await transition(job, "draft", 1))[0].status, "draft");
    const plan = {
      profile,
      responsibleId: field,
      instructions: "Se jobkort",
      ...(job === A ? { estimatedHours: 1.33 } : {}),
    };
    let version = 3;
    for (const missing of ["responsibleId", "profile", "instructions", null]) {
      const payload = { ...plan };
      if (missing) delete payload[missing];
      await db.exec("reset role");
      await query(
        "insert into public.work_order_plan_versions(action_id,organization_id,project_id,version,plan) values($1,$2,$3,$4,$5)",
        [job, org, project, version++, JSON.stringify(payload)],
      );
      await login(manager);
      if (missing) await deny(() => transition(job, "planned", 2), "22023");
    }
    await login(field);
    await deny(() => transition(job, "planned", 2));
    await login(manager);
    assert.equal((await transition(job, "planned", 2))[0].status, "planned");
    await deny(() => transition(job, "assigned", 3), "22023");
    await db.exec(
      `reset role; insert into public.work_order_assignment_versions values(gen_random_uuid(),'${job}',1,'person',null,null,array['${field}'::uuid]);`,
    );
    await login(manager);
    assert.equal((await transition(job, "assigned", 3))[0].status, "assigned");
  }
  console.log(
    "P05 OK · Begge job gennem kladde, planlagt og tildelt. Krav til ansvarlig, profil, instruktion, rolle og tildeling prøvet.",
  );
  console.log("P05 OK · Kunde, sag og to job med kontakt og adgangskontrol");
  await db.exec("reset role");
  await db.exec(migration("20261103082419"));
  await db.exec(migration("20261212221006"));
  const day = "2026-12-12";
  const usage = (action = A) => call("get_work_order_usage", org, project, action);
  const review = () =>
    query("select * from public.list_work_order_time_decisions($1,$2,$3,$4)", [
      org,
      project,
      A,
      day,
    ]);
  const approve = (key) =>
    query("insert into public.work_order_time_approvals(time_id) values ($1)", [key]);
  const reject = (key, reason = "Ret pausen") =>
    query("insert into public.work_order_time_rejections(time_id,reason) values ($1,$2)", [
      key,
      reason,
    ]);
  const time = async (action, minutes, pauses, ver = 1) => {
    const key = randomUUID();
    await query(
      "insert into public.work_order_time_versions(id,action_id,project_id,organization_id,work_date,minutes,break_minutes,version,reason) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [key, action, project, org, day, minutes, pauses, ver, ver > 1 ? "Pausen rettet" : ""],
    );
    return key;
  };
  const approvedTime = () => call("get_project_approved_time_export", org, project, day, day);
  await login(field);
  await deny(() => usage());
  await deny(() => review());
  await deny(() => time(A, 1430, 11), "23514");
  await deny(() => time(A, 55, -1), "23514");
  const v1 = await time(A, 90, 10);
  await time(B, 30, 0);
  await deny(() => time(A, 0, 45, 2), "23514");
  await deny(() => reject(v1));
  await login(manager);
  await deny(() => call("get_work_order_usage", randomUUID(), project, A));
  await deny(() => reject(v1, "   "), "23514");
  await approve(v1);
  await deny(() => reject(v1), "PT409");
  assert.equal((await approvedTime())[0].minutes, 90);
  await login(field);
  const v2 = await time(A, 85, 15, 2);
  await login(manager);
  await deny(() => reject(v1), "PT409");
  await reject(v2);
  await deny(() => approve(v2), "PT409");
  assert.deepEqual((await usage()).time, { approved: 0, pending: 0, rejected: 85, breaks: 0 });
  assert.equal((await review())[0].rejection, "Ret pausen");
  assert.equal((await call("get_work_order_time_summary", org, project, A)).minutes, 0);
  const projectTimes = await query(
    "select * from public.list_project_work_order_time_review($1,$2)",
    [org, project],
  );
  assert.equal(Number(projectTimes.find((r) => r.action_id === A).pending_entries), 0);
  assert.equal(Number(projectTimes.find((r) => r.action_id === B).minutes), 30);
  assert.deepEqual(await approvedTime(), []);
  await login(other);
  await deny(() => usage());
  assert.equal((await query("select * from public.work_order_time_rejections")).length, 0);
  await login(field);
  assert.equal(
    (await query("select * from public.work_order_time_rejections"))[0].reason,
    "Ret pausen",
  );
  assert.equal(
    (
      await query("select public.next_rejected_work_order_day($1,$2,$3)::text as day", [
        org,
        project,
        A,
      ])
    )[0].day,
    day,
  );
  assert.equal(await call("next_rejected_work_order_day", org, project, B), null);
  const v3 = await time(A, 80, 20, 3);
  assert.equal(await call("next_rejected_work_order_day", org, project, A), null);
  await login(manager);
  assert.deepEqual((await usage()).time, { approved: 0, pending: 80, rejected: 0, breaks: 20 });
  assert.equal((await review())[0].correction, "Pausen rettet");
  await approve(v3);
  assert.deepEqual(
    (await approvedTime()).map((r) => r.time_id),
    [v3],
  );
  const own = await time(B, 15, 1);
  await deny(() => reject(own));
  await deny(() => approve(own));
  assert.equal((await usage(B)).time.pending, 45);
  assert.equal((await usage(B)).estimatedHours, null);
  assert.equal((await usage()).estimatedHours, 1.33);
  console.log(
    "P06 OK · Pause, egenkontrol, afvist v2 erstatter godkendt v1, kun rettet v3 tæller. B adskilt.",
  );
  const material = async (action, unit, quantity, previous = null) => {
    const key = randomUUID();
    await query(
      "insert into public.work_order_material_versions(id,entry_id,action_id,organization_id,project_id,material,unit,quantity_milli,version,reason) values ($1,$2,$3,$4,$5,'Grus',$6,$7,$8,$9)",
      [
        key,
        previous ?? key,
        action,
        org,
        project,
        unit,
        quantity,
        previous ? 2 : 1,
        previous ? "Kontrolvejning" : "",
      ],
    );
    return key;
  };
  await login(field);
  const first = await material(A, "kg", 2100);
  await deny(() => material(A, "l", 1250, first), "22023");
  await material(A, "kg", 1250, first);
  await material(A, "kg", 125);
  await material(A, "l", 10);
  await material(B, "m3", 1000);
  await login(manager);
  assert.deepEqual((await usage()).materials, [
    { material: "Grus", unit: "kg", milli: 1375 },
    { material: "Grus", unit: "l", milli: 10 },
  ]);
  assert.deepEqual((await usage(B)).materials, [{ material: "Grus", unit: "m3", milli: 1000 }]);
  console.log("P06 OK · Aktuel mængde 1,375 kg og 0,010 l på A, 1 m³ på B. Enhedsskift afvist.");
  await query(
    "insert into organization_work_equipment(id,organization_id,source_project_id,name,kind) values ($1,$2,$3,'Målestok','tool')",
    [tool, org, project],
  );
  const reserve = (key, job) =>
    query(
      "select public.reserve_work_order_equipment($1,$2,$3,$4,$5,current_date-1,current_date+1)",
      [key, org, project, job, tool],
    );
  const custody = (operation) =>
    call("change_work_order_equipment_custody", org, project, A, booking, operation, randomUUID());
  await reserve(booking, A);
  await deny(() => reserve(randomUUID(), B), "23P01");
  assert.equal((await usage()).equipment[0].status, "reserved");
  await login(field);
  await deny(() => reserve(randomUUID(), B));
  await custody("checkout");
  await login(manager);
  assert.equal((await usage()).equipment[0].status, "checked_out");
  await login(field);
  await custody("return");
  await login(manager);
  const actual = await usage();
  assert.equal(actual.equipment[0].status, "returned");
  assert.ok(actual.equipment[0].out && actual.equipment[0].returned);
  assert.deepEqual((await usage(B)).equipment, []);
  assert.deepEqual(actual.time, { approved: 80, pending: 0, rejected: 0, breaks: 20 });
  assert.ok(!JSON.stringify(actual).match(/price|billing|invoice|draft|rate/i));
  console.log(
    "P06 OK · Reserveret, udleveret og afleveret på A, overlap afvist. Udtræk uden priser eller faktura.",
  );
  if (process.argv.includes("--browser")) {
    const { runBrowser } = await import("./job-usage/browser.mjs");
    await runBrowser({ db, query, call, login, migration, org, project, manager, field, A, B });
  }
} catch (error) {
  console.error(
    error.message,
    error.detail ?? "",
    error.where ?? "",
    error.stack
      ?.split("\n")
      .filter((l) => l.includes("job-usage-local"))
      .join("\n"),
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
