import { PGlite } from "@electric-sql/pglite";
import { setup, id, hash, hashes } from "./fixture.mjs";
import { photos } from "./photos.mjs";
import assert from "node:assert/strict";

const db = new PGlite(); // Intentionally no connection options or network.
const before = process.argv.includes("--before");
const q = (sql, args = []) => db.query(sql, args).then((x) => x.rows);
const one = (sql, args = []) => q(sql, args).then((rows) => rows[0]);
const login = (n) => db.exec("reset role;set fixture.uid='" + id(n) + "';set role authenticated");
const owner = async (sql, args = []) => {
  await db.exec("reset role");
  await q(sql, args);
  await db.exec("set role authenticated");
};
const visible = () => q("select * from public.r08_verified_copy order by workspace_version");
const copy = structuredClone;
let tests = 0,
  unsafe = 0;
const ok = (name) => {
  tests++;
  console.log(before ? "BASE" : "PASS", name);
};
async function isolated(label, fn) {
  await db.exec("begin");
  try {
    await fn();
    ok(label);
  } catch (e) {
    console.error("FAIL", label);
    throw e;
  } finally {
    await db.exec("rollback");
  }
}
const blocked = async (fn, code = "42501") => assert.rejects(fn, { code });
const summary = "Intern kladde",
  limitations = "Ingen effektmåling",
  title = "Prøve",
  text = "Vand synligt ved broen.";
const good = "Partneren har målt vandstanden ved broen.";
const partial = { suggestion: "review", model_version: "demo-1", score: 1, status: "experimental" };
const raw = JSON.stringify(partial);
const refs = [5, 6].map((n) => "media:" + id(n));
const section = (n, body, basis = "observed") => ({
  id: "section-" + n,
  title: "Afsnit " + n,
  basis,
  reviewed: true,
  text: body,
  sourceIds: refs,
});
const rc = async (report, version, status, content) =>
  (
    await one("select public.save_report_revision($1,$2,$3,$4,$5,$6) r", [
      report,
      id(3),
      id(2),
      version,
      status,
      JSON.stringify(content),
    ])
  ).r;
async function review(n = 4) {
  return one(
    "insert into public.watercourse_observation_reviews(observation_id,approved_by,approved_at) values($1,$2,'1900-01-01') returning *, to_jsonb(approved_at)#>>'{}' stamp",
    [id(n), id(13)],
  );
}
async function observation(n = 4, body = text, level = "observed", media = [5, 6]) {
  return one(
    "insert into public.watercourse_observations(id,organization_id,project_id,centerline_version_id,segment_id,kind,text,feature_key,source_ids,determination_level) values($1,$2,$3,$4,'N2','water',$5,$6,$7,$8) returning *",
    [id(n), id(3), id(2), id(7), body, "bro-" + n, media.map(id), level],
  );
}
const bodyFor = (n, value, stamp) =>
  [
    "Bro · station 120–180 m · bro-" + n + ". " + value,
    "Kildefoto: " + refs.join(", ") + ".",
    "Centerlinjeversion 1 (" +
      id(7) +
      "), delstrækning N2. Linjekilde: Kort. Opmålingsmetode: turf-7.3.5-geodesic-wgs84-v1.",
    "Synligt vand · Observeret. Observation " +
      id(n) +
      ". Gennemgået " +
      stamp +
      " af " +
      id(9) +
      ". Forbehold: ingen registreret.",
  ].join("\n");
function report(body) {
  return {
    title,
    scope: "N2",
    audience: "Intern",
    templateId: "watercourse",
    sections: [
      section(1, summary, "documented"),
      section(4, body),
      section(10, limitations, "not_measured"),
    ],
    sources: refs.map((id, i) => ({ id, checksum: hashes[i] })),
  };
}
async function flow(value = text, n = 4) {
  await login(10);
  const obs = await observation(n, value);
  await login(9);
  const assessment = await review(n);
  assert.equal(assessment.approved_by, id(9));
  assert(!assessment.stamp.startsWith("1900"));
  const body = bodyFor(n, value, assessment.stamp);
  if (!before) {
    const current = await one("select body from private.n04_observations where id=$1", [id(n)]);
    assert.equal(current?.body, body);
  }
  const c = report(body);
  await login(10);
  const draft = await rc(null, 0, "draft", c);
  const submitted = await rc(draft.report_id, 1, "review", c);
  await login(9);
  const approved = await rc(draft.report_id, 2, "approved", c);
  return {
    obs,
    assessment,
    body,
    c,
    draft,
    submitted,
    approved,
    payload: { summary, limitations, source: approved.id + ":" + id(n), results: value },
  };
}
let base;
const save = (delta = {}, opts = {}) =>
  one(
    "insert into public.project_workspace_entries(project_id,organization_id,kind,title,payload,entry_id,version) values($1,$2,'public_page',$3,$4,coalesce($5,gen_random_uuid()),$6) returning *",
    [
      opts.project ?? id(2),
      id(3),
      opts.title ?? title,
      JSON.stringify({ ...base.payload, ...delta }),
      opts.entry ?? null,
      opts.version ?? 1,
    ],
  );
const sql = (statement, args) => () => owner(statement, args);
const revise = async (fn) => {
  const c = copy(base.approved.content);
  fn(c);
  await owner("update report_revisions set content=$1 where report_id=$2 and version>=2", [
    JSON.stringify(c),
    base.approved.report_id,
  ]);
};
async function probe(label, delta = {}, modify = async () => {}, opts = {}, internal = false) {
  await isolated(label, async () => {
    await modify();
    if (before) {
      await save(delta, opts);
      unsafe++;
      return;
    }
    if (internal) {
      const note = await save(delta, opts);
      assert.deepEqual(note.payload, { ...base.payload, ...delta });
      assert.equal((await visible()).length, 0);
    } else await blocked(() => save(delta, opts));
  });
}
try {
  await setup(db, before);
  await login(10);
  await q(
    "insert into watercourse_versions(id,organization_id,project_id,version,geometry,crs,direction,source,length_m,method,segments) values($1,$2,$3,1,$4,'EPSG:4326','downstream','Kort',1,'GPS',$5)",
    [
      id(7),
      id(3),
      id(2),
      JSON.stringify({
        type: "LineString",
        coordinates: [
          [9, 55],
          [9, 55.01],
        ],
      }),
      JSON.stringify([{ id: "N2", name: "Bro", fromM: 120, toM: 180 }]),
    ],
  );
  base = await flow();
  await isolated("approved exact copy", async () => {
    await save();
    if (!before) {
      const rows = await visible();
      assert.equal(rows.length, 1);
      const [row] = rows;
      assert.equal(row.results, text);
      assert.equal(row.approved_by, id(9));
      assert.equal(row.report_version, 3);
      assert.deepEqual(
        row.photos.map((p) => p.checksum),
        hashes,
      );
    }
  });
  await isolated("unrestricted internal note", async () => {
    await save({
      results: "",
      source: "Internt notat",
      summary: "Estimat, mulig odder og usikker effekt.",
    });
    if (!before) assert.equal((await visible()).length, 0);
  });
  const alternative = await flow(good, 15);
  await isolated("legitimate prose with role", async () => {
    await save(alternative.payload);
    if (!before) assert.equal((await visible())[0].results, good);
  });
  await probe("01 changed result", { results: "Odder registreret." });
  await probe("02 draft", {}, sql("update report_revisions set status='draft' where version=3"));
  await probe("03 superseded", {}, async () => {
    await rc(base.approved.report_id, 3, "draft", base.c);
  });
  await probe("04 missing review", {}, sql("delete from watercourse_observation_reviews"));
  await probe(
    "05 late review",
    {},
    sql("update watercourse_observation_reviews set approved_at=now()+interval '1 day'"),
  );
  await probe(
    "06 wrong original",
    {},
    sql("update project_media set sha256=repeat('b',64) where id=$1", [id(5)]),
  );
  await probe(
    "07 species suggestion",
    {},
    sql(
      "update watercourse_observations set kind='species',determination_level='species_suggestion'",
    ),
  );
  await probe("08 wrong reviewer in report", {}, () =>
    revise((c) => {
      c.sections[1].text = base.body.replace(id(9), id(11));
    }),
  );
  await probe("09 negation in report", {}, () =>
    revise((c) => {
      c.sections[1].text = "Afvist på stedet: " + base.body;
    }),
  );
  await probe("10 partial model in results", { results: raw }, async () => {
    await owner("update watercourse_observations set text=$1", [raw]);
    await revise((c) => {
      c.sections[1].text = base.body.replace(text, raw);
    });
  });
  await probe("11 unsupported summary", { summary: "Der er godkendt 84 biodiversitetskreditter." });
  await probe(
    "12 unsupported summary without result (internal only)",
    { results: "", summary: "Der er godkendt 84 biodiversitetskreditter." },
    undefined,
    {},
    true,
  );
  await probe("13 model in limitations", { limitations: raw });
  await probe("14 unsupported title", {}, undefined, { title: "84 kreditter er godkendt" });
  if (before) assert.equal(unsafe, 14);
  if (!before) {
    const jobRpc = async (n = 31) =>
      (
        await one("select public.save_approved_work_order_report($1,$2,$3,$4,$5) as doc", [
          id(3),
          id(2),
          id(30),
          id(n),
          id(n + 1),
        ])
      ).doc;
    const seedJob = async (value, decision = "approved") => {
      const card = {
        id: id(34),
        recordedAt: "2026-12-10T10:00:00Z",
        version: 2,
        templateVersionId: id(35),
        template: {
          title: "Rist ved bro",
          fields: [{ key: "result", type: "text", label: "Observation" }],
        },
        values: { result: value },
      };
      const snap = {
        execution: { values: { dataBasis: "synthetic", method: "Feltbesøg" } },
        plan: { version: 1, plan: { title: "Job A" } },
        evidence: hashes.map((sha256, i) => ({
          id: id(50 + i),
          upload_id: "p" + (i + 1),
          version: 1,
          observation_version_id: card.id,
          observation_snapshot: card,
          original_snapshot: { sha256, capturedAt: "2026-12-10T10:00:00Z" },
        })),
      };
      await owner(
        "insert into work_order_submission_versions values($1,$2,$3,$4,$5,2,$6,$7,'N2',$8)",
        [
          id(31),
          id(30),
          id(3),
          id(2),
          id(10),
          hash(JSON.stringify(snap)),
          id(33),
          JSON.stringify(snap),
        ],
      );
      await owner(
        "insert into work_order_lifecycle_versions values($1,'review',$2,'execution_and_documentation',$3,$4,$5,$6,$7,now(),'Fiktiv prøve')",
        [id(32), decision, id(30), id(3), id(2), id(31), id(9)],
      );
    };
    await isolated("work order: accepted v2 yields draft v1 without model", async () => {
      await seedJob("Rist og udløb er synlige.");
      const r = await jobRpc();
      assert.equal(r.status, "draft");
      assert.equal(r.version, 1);
      assert.equal(r.content.workOrderApproval.submissionVersion, 2);
      assert.equal((await jobRpc()).id, r.id);
      assert.deepEqual(
        r.content.sources.map((s) => s.checksum),
        hashes,
      );
      assert(r.content.sections.at(-1).text.includes("Rist og udløb er synlige."));
      assert.equal(r.content.sections.at(-1).reviewed, false);
      assert.equal((await visible()).length, 0);
    });
    await isolated("work order: returned submission cannot be imported", async () => {
      await seedJob("Kun rist synlig.", "returned");
      await blocked(() => jobRpc());
    });
    await isolated("work order: wrong submission cannot be imported", async () => {
      await seedJob(text);
      await blocked(() => jobRpc(35));
    });
    for (const value of [
      partial,
      raw,
      { schema: "freyra.photo.v1", revision: 1, job_id: "B", photo_sha256: hashes[1], ...partial },
    ]) {
      await isolated("work order: model introduced after input validation", async () => {
        await seedJob(value);
        await blocked(() => jobRpc());
      });
    }
    const src = base.approved.id + ":" + id(4);
    const original = base.approved.content;
    assert.equal(base.payload.source, src);
    await isolated("N04 legitimate report draft and internal note remain unverified", async () => {
      await login(10);
      const c = copy(base.c);
      c.sections[1].text =
        "Mulig odder? Partnerens estimat er usikkert. Ingen bekræftede kreditter.";
      c.sections[1].reviewed = false;
      const draft = await rc(null, 0, "draft", c);
      assert.equal(draft.content.sections[1].text, c.sections[1].text);
      await save({ source: "Arbejdspapir", results: "", summary: c.sections[1].text });
      assert.equal((await visible()).length, 0);
    });
    for (const [name, value] of Object.entries({
      full: {
        schema: "freyra.photo.v1",
        job_id: "A",
        revision: 2,
        photo_sha256: hashes[0],
        ...partial,
      },
      partial,
      suggestion: { suggestion: "no_signal" },
      unavailable: { suggestion: "unavailable", score: null },
      old: { revision: 1, photo_sha256: hashes[0] },
      changed: { photo_sha256: hashes[1], score: 0.1 },
      other: { job_id: "B", model_version: "demo-0" },
      nested: [{ analysis: partial }],
      string: raw,
      prefixed: "Notat " + raw,
      twice: JSON.stringify(raw),
      unicode: '{"sugges\\u0074ion":"review"}',
      status: { status: "experimental", score: 0.8 },
    })) {
      await isolated("N04 blocks " + name, async () => {
        const c = copy(base.c);
        if (typeof value === "string") c.sections[1].text = value;
        else c.sources[0].analysis = value;
        await blocked(() => rc(null, 0, "draft", c));
      });
    }
    await isolated("N04 direct insert and normalised content", async () => {
      const c = copy(base.c);
      c.sections[1].text = raw;
      await blocked(() =>
        q(
          "insert into report_revisions(report_id,version,status,content) values($1,4,'draft',$2)",
          [base.approved.report_id, JSON.stringify(c)],
        ),
      );
    });
    await isolated("N04 rejects model introduced by later source canonicalisation", async () => {
      await owner("update project_media set title=$1", [raw]);
      await blocked(() => rc(null, 0, "draft", base.c));
    });
    await isolated("no promotion of approved source by editing free text", async () => {
      const c = copy(base.c);
      c.sections[1].text += "\nDer er registreret odder.";
      const r = await rc(base.approved.report_id, 3, "review", c);
      assert.equal(r.status, "review");
      await login(14);
      await blocked(() => rc(r.report_id, 4, "approved", c));
    });
    await isolated("approval requires exact previous content", async () => {
      const r = await rc(base.approved.report_id, 3, "review", base.c);
      const c = copy(base.c);
      c.sections[0].text += " Tilføjelse.";
      await login(14);
      await blocked(() => rc(r.report_id, 4, "approved", c));
    });
    await isolated("no self approval of report even for manager", async () => {
      const r = await rc(base.approved.report_id, 3, "review", base.c);
      await blocked(() => rc(r.report_id, 4, "approved", base.c));
    });
    await isolated("no self review of observation", async () => {
      await login(10);
      await observation(44);
      await blocked(() => review(44));
    });
    await isolated("editor cannot approve reviewed report", async () => {
      const r = await rc(base.approved.report_id, 3, "review", base.c);
      await login(10);
      await blocked(() => rc(r.report_id, 4, "approved", base.c));
    });
    await isolated("missing photo before review", async () => {
      await login(10);
      await observation(43);
      await login(9);
      await owner("delete from project_media where id=$1", [id(6)]);
      await blocked(() => review(43));
    });
    await isolated("review refuses raw data even if marked observed", async () => {
      await login(10);
      await observation(43, raw);
      await login(9);
      await blocked(() => review(43));
    });
    await isolated("screening review has no proof for factual claims", async () => {
      await login(10);
      await observation(43, "Forslag", "species_suggestion");
      await login(9);
      const r = await review(43);
      assert.equal(r.n04_evidence_hash, null);
      assert.equal(
        (await q("select id from private.n04_observations where id=$1", [id(43)])).length,
        0,
      );
    });
    await isolated("correction and replacement require renewed review and new entry", async () => {
      const e = await save();
      const c = copy(base.c);
      c.sections[0].text = "Rettet, 12. december.";
      await login(10);
      const returned = await rc(base.approved.report_id, 3, "draft", {
        ...c,
        requestedCorrection: { reviewedVersion: 3, sectionId: "section-1", reason: "Ret dato" },
      });
      assert.equal(returned.version, 4);
      assert.equal((await visible()).length, 0);
      const next = await rc(returned.report_id, 4, "review", c);
      await login(9);
      const done = await rc(next.report_id, 5, "approved", c);
      assert.equal((await visible()).length, 0);
      await save(
        { summary: c.sections[0].text, source: done.id + ":" + id(4) },
        { entry: e.entry_id, version: 2 },
      );
      const rows = await visible();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].summary, c.sections[0].text);
      assert.equal(rows[0].report_version, 6);
      assert.equal(
        (await one("select content from report_revisions where id=$1", [base.approved.id])).content
          .title,
        title,
      );
    });
    await isolated("withdrawal by later internal version hides history", async () => {
      const e = await save();
      assert.equal((await visible()).length, 1);
      await save(
        { results: "", summary: "Afventer ny kontrol." },
        { entry: e.entry_id, version: 2 },
      );
      assert.equal((await visible()).length, 0);
      assert.equal((await q("select id from project_workspace_entries")).length, 2);
    });
    for (const [name, stmt] of Object.entries({
      "lost receipt": "delete from field_photo_receipts",
      "rejected receipt": "update field_photo_receipts set status='rejected'",
      "different storage version": "update field_photo_uploads set object_version='2'",
      "changed byte length": "update field_photo_receipts set size_bytes=size_bytes+1",
      "missing photo": "delete from project_media where id='" + id(6) + "'",
      "other project":
        "update project_media set project_id='" + id(20) + "' where id='" + id(5) + "'",
      "replaced original":
        "update project_media set sha256=repeat('f',64) where id='" + id(6) + "'",
      "new photo version same bytes":
        "update project_media set uploaded_at=uploaded_at+interval '1 second'",
      "changed photo point": "update project_media set photo_point_review='{}'",
      "withdrawn review":
        "delete from watercourse_observation_reviews where observation_id='" + id(4) + "'",
      "no historical pin": "update watercourse_observation_reviews set n04_evidence_hash=null",
      "new report draft": "update report_revisions set status='draft' where version=3",
      "different observation text": "update watercourse_observations set text='Omskrevet'",
      "withdrawn membership": "delete from project_members where user_id='" + id(9) + "'",
    })) {
      await isolated("read recheck: " + name, async () => {
        await save();
        assert.equal((await visible()).length, 1);
        await owner(stmt);
        assert.equal((await visible()).length, 0);
      });
    }
    for (const [n, label, canSee] of [
      [11, "field", true],
      [12, "viewer", true],
      [13, "outsider", false],
    ]) {
      await isolated("role " + label + " read", async () => {
        await save();
        await login(n);
        assert.equal((await visible()).length, canSee ? 1 : 0);
      });
      await isolated("role " + label + " may not write copy", async () => {
        await login(n);
        await blocked(() => save());
      });
      await isolated("role " + label + " may not approve observation", async () => {
        await login(10);
        await observation(42);
        await login(n);
        await blocked(() => review(42));
      });
    }
    await isolated("anonymous has no access to approved copy", async () => {
      await save();
      await db.exec("reset role;set role anon");
      await blocked(visible);
    });
    await isolated("wrong report source and mismatched revision", async () => {
      await blocked(() => save({ source: alternative.approved.id + ":" + id(4) }));
    });
    await isolated("missed report version fails", async () => {
      await assert.rejects(() => rc(base.approved.report_id, 2, "draft", base.c), /Report changed/);
    });
    await isolated("second entry with stale version fails", async () => {
      const e = await save();
      await assert.rejects(
        () => save({}, { entry: e.entry_id, version: 1 }),
        /Version or project conflict/,
      );
    });
    await isolated("exact source set: missing second reference", async () => {
      const c = copy(base.c);
      c.sections[1].sourceIds = refs.slice(0, 1);
      await login(10);
      await rc(base.approved.report_id, 3, "review", c);
      await login(9);
      await blocked(() => rc(base.approved.report_id, 4, "approved", c));
    });
    await isolated("two reviewed observations and shared originals", async () => {
      const c = copy(base.c);
      c.sections[1].text += "\n\n" + alternative.body;
      await login(10);
      await rc(base.approved.report_id, 3, "review", c);
      await login(9);
      const final = await rc(base.approved.report_id, 4, "approved", c);
      await save({ source: final.id + ":" + id(15), results: good });
      assert.equal((await visible())[0].results, good);
    });
    await isolated("negative: other job source", async () => {
      await blocked(() => save({ source: src }, { project: id(20) }));
    });
    await isolated("internal free text across fields stays outside verified copy", async () => {
      const delta = {
        results: "",
        source: "Notat om screening",
        summary: "Estimat for 84 kreditter er ikke dokumenteret.",
        limitations: "Et ubekræftet artsfund skal vurderes. Partneren afventer.",
      };
      const e = await save(delta, { title: "Prøve · kredit og finansiering" });
      assert.deepEqual(e.payload, delta);
      assert.equal((await visible()).length, 0);
    });
    await isolated("same project, wrong organization", async () => {
      await blocked(() =>
        q(
          "insert into project_workspace_entries(project_id,organization_id,kind,title,payload,version) values($1,$2,'public_page',$3,$4,1)",
          [id(2), id(99), title, JSON.stringify(base.payload)],
        ),
      );
    });
    await isolated("independent reviewer cannot approve a pending correction", async () => {
      const c = {
        ...base.c,
        requestedCorrection: {
          sectionId: "section-4",
          reviewedVersion: 2,
          reason: "Brug nyt foto",
        },
      };
      await login(10);
      await rc(base.approved.report_id, 3, "review", c);
      await login(9);
      await blocked(() => rc(base.approved.report_id, 4, "approved", c));
    });
    await isolated(
      "replacing bytes and resubmitting a matching new checksum still needs a new review",
      async () => {
        const c = copy(base.c);
        const digest = "e".repeat(64);
        c.sources[0].checksum = digest;
        await owner("update project_media set sha256=$1 where id=$2", [digest, id(5)]);
        await login(10);
        await rc(base.approved.report_id, 3, "review", c);
        await login(9);
        await blocked(() => rc(base.approved.report_id, 4, "approved", c));
      },
    );
    await isolated("field cannot create report even with matching claims", async () => {
      await login(11);
      await blocked(() => rc(null, 0, "draft", base.c));
    });
    await isolated("outsider cannot read report or raw observation", async () => {
      await login(13);
      for (const name of [
        "report_revisions",
        "watercourse_observations",
        "private.n04_observations",
        "private.r08_copy",
      ])
        assert.equal((await q("select * from " + name)).length, 0);
    });
    await isolated("write denied after permission change before approval", async () => {
      await login(10);
      await rc(base.approved.report_id, 3, "review", base.c);
      await login(9);
      await owner("update project_members set role='editor' where user_id=$1", [id(9)]);
      await blocked(() => rc(base.approved.report_id, 4, "approved", base.c));
    });
    await isolated("version history unchanged after denied attempt", async () => {
      const e = await save();
      await db.exec("savepoint second");
      await blocked(() => save({ summary: "Ikke godkendt" }, { entry: e.entry_id, version: 2 }));
      await db.exec("rollback to second");
      const rows = await visible();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].workspace_version, 1);
      assert.equal((await one("select count(*)::int as n from project_workspace_entries")).n, 1);
    });
    await isolated("title and limitations from another revision cannot be pasted", async () => {
      const c = copy(base.c);
      c.sections[2].text = "Ny begrænsning.";
      c.title = "Anden version";
      await login(10);
      await rc(base.approved.report_id, 3, "review", c);
      await login(9);
      const approved = await rc(base.approved.report_id, 4, "approved", c);
      await blocked(() => save({ source: approved.id + ":" + id(4) }));
    });
    await isolated("workspace result cannot mix partner or funding keys", async () => {
      await assert.rejects(() => save({ partner: "Fiktiv", amount: "1234" }), /Invalid fields/);
    });
    assert.deepEqual(
      (await q("select sha256 from reviewed_report_media_sources order by id")).map(
        (x) => x.sha256,
      ),
      hashes,
    );
    assert.deepEqual(
      (await one("select content from report_revisions where id=$1", [base.approved.id])).content,
      original,
    );
  }
  assert.equal((await one("select count(*)::int n from project_workspace_entries")).n, 0);
  assert.deepEqual(photos.map(hash), hashes);
  console.log(
    "TOTAL",
    tests,
    "baseline cases accepted without checks",
    unsafe,
    "all workspace probes rolled back; both original hashes unchanged",
  );
} catch (e) {
  console.error(e.message, e.code, e.where, e.stack?.split("\n").slice(0, 6).join("\n"));
  process.exitCode = 1;
} finally {
  await db.close();
}
