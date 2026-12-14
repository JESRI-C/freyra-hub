import { it, expect, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { setup, id, hashes } from "./fixture.mjs";
const api = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: api }));
import {
  getReportRevisions,
  saveReportDocument,
  loadReportSources,
  loadReviewedReportObservations,
} from "@/services/report-document-service";
import { generateReportFile, reportLines } from "@/lib/report-export";
import { newReportContent } from "@/lib/report-document";

it("real 29ad274 client through the SQL RPC, approved copy, then receipt withdrawal", async () => {
  const db = new PGlite(),
    project = id(2),
    org = id(3);
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const login = (n) => db.exec("reset role;set fixture.uid='" + id(n) + "';set role authenticated");
  try {
    await setup(db, false);
    // Only transport is simulated. The rows are read as PostgreSQL JSON just like PostgREST.
    const selects = {
      reviewed_report_media_sources:
        "select to_jsonb(m) as row from reviewed_report_media_sources m order by id",
      evidence_files: "select null as row where false",
      watercourse_observations: `select to_jsonb(o)||jsonb_build_object('watercourse_versions',to_jsonb(l),
    'watercourse_observation_reviews',to_jsonb(v)) as row from watercourse_observations o
    join watercourse_observation_reviews v on v.observation_id=o.id
    join watercourse_versions l on l.id=o.centerline_version_id order by o.id`,
      report_documents: "select to_jsonb(d) as row from report_documents d",
      report_revisions: "select to_jsonb(r) as row from report_revisions r order by version desc",
    };
    api.from.mockImplementation((table) => {
      const read = async () => (await query(selects[table])).map((r) => r.row);
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: (await read())[0] }),
        order: () => (table === "report_revisions" ? read().then((data) => ({ data })) : q),
        range: async () => {
          const data = await read();
          return { data, count: data.length };
        },
      };
      return q;
    });
    api.rpc.mockImplementation(async (name, p) => {
      expect(name).toBe("save_report_revision");
      const [r] = await query("select save_report_revision($1,$2,$3,$4,$5,$6) as data", [
        p._report_id,
        p._organization_id,
        p._project_id,
        p._expected_version,
        p._status,
        JSON.stringify(p._content),
      ]);
      return r;
    });
    await login(10);
    await query(
      "insert into watercourse_versions(id,organization_id,project_id,version,geometry,crs,direction,source,length_m,method,segments) values($1,$2,$3,1,$4,'EPSG:4326','downstream','Kort',1,'GPS',$5)",
      [
        id(7),
        org,
        project,
        JSON.stringify({
          type: "LineString",
          coordinates: [
            [9, 55],
            [9, 55.05],
          ],
        }),
        JSON.stringify([{ id: "N2", name: "Bro", fromM: 120.5, toM: 1120.25 }]),
      ],
    );
    const claim = "Partneren har målt vandstanden ved broen. Det tidligere estimat er usikkert.";
    await query(
      "insert into watercourse_observations(id,organization_id,project_id,centerline_version_id,segment_id,kind,text,feature_key,source_ids,determination_level,comparison,quality_flags) values($1,$2,$3,$4,'N2','water',$5,'bro',$6,'observed',$7,$8)",
      [
        id(4),
        org,
        project,
        id(7),
        claim,
        [id(5), id(6)],
        JSON.stringify({
          beforeId: id(5),
          afterId: id(6),
          beforeLight: "Sol",
          afterLight: "Skygge",
        }),
        ["missing_gps", "lighting_not_comparable"],
      ],
    );
    await login(9);
    await query("insert into watercourse_observation_reviews(observation_id) values($1)", [id(4)]);
    await login(10);
    const c = newReportContent("Prøvepark Nord", "Intern prøve", "N2", "Internt");
    c.sources = await loadReportSources(project);
    const [obs] = await loadReviewedReportObservations(project, org);
    expect(obs.text).toBe((await query("select body from private.n04_observations"))[0].body);
    expect(obs.text).toContain("120,5–1.120,25");
    c.sections = c.sections.map((s, i) => ({
      ...s,
      reviewed: true,
      basis: i === 3 ? "observed" : "documented",
      sourceIds: obs.sourceIds,
      text:
        i === 3
          ? obs.text
          : i === 0
            ? "Vand ved broen."
            : i === 9
              ? "Ingen effektmåling."
              : "Fiktivt arbejdsgrundlag.",
    }));
    const save = (content, status, last) =>
      saveReportDocument({
        projectId: project,
        organizationId: org,
        content,
        status,
        expectedVersion: last?.version ?? 0,
        reportId: last?.report_id ?? null,
      });
    const draft = await save(c, "draft");
    expect(reportLines(draft).join(" ")).toContain("KLADDE");
    const reviewed = await save(draft.content, "review", draft);
    await login(9);
    const approved = await save(reviewed.content, "approved", reviewed);
    const [loaded] = await getReportRevisions(org, project, approved.report_id);
    const lines = reportLines(loaded).join(" ");
    for (const marker of [claim, id(9), obs.approvedAt, ...hashes, "Godkendt"])
      expect(lines).toContain(marker);
    expect((await generateReportFile(loaded, "pdf")).bytes.length).toBeGreaterThan(500);
    const fields = {
      summary: c.sections[0].text,
      results: claim,
      limitations: c.sections[9].text,
      source: loaded.id + ":" + id(4),
    };
    await query(
      "insert into project_workspace_entries(organization_id,project_id,kind,title,payload,version) values($1,$2,'public_page',$3,$4,1)",
      [org, project, c.title, JSON.stringify(fields)],
    );
    expect((await query("select results from r08_verified_copy"))[0].results).toBe(claim);
    await db.exec("reset role;delete from field_photo_receipts;set role authenticated");
    expect(await query("select * from r08_verified_copy")).toHaveLength(0);
    const [stale] = await getReportRevisions(org, project, approved.report_id);
    expect(() => reportLines(stale)).toThrow(/Observationen/);
  } finally {
    await db.close();
  }
});
