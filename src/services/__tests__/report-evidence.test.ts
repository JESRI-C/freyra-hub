import { beforeEach, expect, it, vi } from "vitest";
import { newReportContent, type ReportRevision } from "@/lib/report-document";
import { reportLines, generateReportFile } from "@/lib/report-export";
import { buildWorkOrderReportPackage } from "@/lib/workflow-report-package";
import { verifyJobReport } from "../verify-job-report";
import {
  getReportRevisions,
  loadReportSources,
  loadReviewedReportObservations,
  saveReportDocument,
} from "../report-document-service";

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: db }));
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const photo = {
  id: id(2),
  uploaded_at: "2026-12-01T10:00:00Z",
  sha256: "a".repeat(64),
  title: "N2",
  category: "photo",
  captured_at: null,
  file_path: "p2.png",
  lat: null,
  lng: null,
  mime_type: "image/png",
};
const text =
  "Odder ved broen. Det tidligere estimat er ubekræftet. Partneren har målt vandstanden.";
const observation = {
  id: id(3),
  text,
  source_ids: [photo.id],
  determination_level: "observed",
  kind: "water",
  quality_flags: [],
  feature_key: "N2",
  segment_id: "N2",
  centerline_version_id: id(4),
  watercourse_versions: {
    id: id(4),
    version: 1,
    method: "GPS",
    source: "Kort",
    segments: [{ id: "N2", name: "Bro", fromM: 120, toM: 180 }],
  },
  watercourse_observation_reviews: { approved_at: "2026-12-02T10:00:00Z", approved_by: id(5) },
};
let tables: Record<string, unknown[]>;
let row: ReportRevision;
const read = async () => (await getReportRevisions("org", "project", id(1)))[0];
beforeEach(async () => {
  vi.resetAllMocks();
  tables = {
    watercourse_observations: [structuredClone(observation)],
    reviewed_report_media_sources: [structuredClone(photo)],
    evidence_files: [],
  };
  db.from.mockImplementation((table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: { id: id(1) } }),
      order: () => (table === "report_revisions" ? { data: [row] } : q),
      range: async () => ({ data: tables[table], count: tables[table].length }),
    };
    return q;
  });
  const [source] = await loadReportSources("project");
  const [obs] = await loadReviewedReportObservations("project", "org");
  const content = newReportContent("Prøvepark Nord", "Intern", "N2", "Test");
  content.sources = [source];
  content.sections = [
    {
      id: "section-4",
      text: obs.text,
      title: "Observation",
      sourceIds: obs.sourceIds,
      basis: "observed",
      reviewed: true,
    },
  ];
  row = {
    id: id(6),
    report_id: id(1),
    created_at: "2026-12-03T10:00:00Z",
    created_by: id(7),
    version: 2,
    status: "approved",
    content,
  };
});
async function blocked(r: ReportRevision, reason: RegExp) {
  expect(() => reportLines(r)).toThrow(reason);
  await expect(generateReportFile(r, "pdf")).rejects.toThrow(reason);
  await expect(buildWorkOrderReportPackage(r)).rejects.toThrow(reason);
}
it.each([
  { suggestion: "review", score: 1, status: "experimental", model_version: "demo-1" },
  { suggestion: "no_signal" },
  { suggestion: "unavailable", score: null },
  { model_version: "demo-1" },
  { photo_sha256: "b".repeat(64) },
  { score: 0.8, status: "experimental" },
])("rejects partial envelopes in JSON and extra source data %j", async (value) => {
  row.status = "draft";
  const r = structuredClone(row);
  Object.assign(r.content.sources[0], { analysis: value });
  await blocked(r, /modeldata/);
  row.content.sections[0].text = "Notat " + JSON.stringify(value);
  await blocked(await read(), /modeldata/);
});
it("keeps a reviewed observation, reviewer, timestamp and photo without a model", async () => {
  const saved = await read();
  const lines = reportLines(saved).join("\n");
  for (const word of [
    text,
    id(5),
    observation.watercourse_observation_reviews.approved_at,
    photo.sha256,
    "Godkendt",
  ])
    expect(lines).toContain(word);
  expect((await generateReportFile(saved, "pdf")).bytes.length).toBeGreaterThan(500);
  db.rpc.mockResolvedValue({ data: row });
  await saveReportDocument({
    organizationId: "org",
    projectId: "project",
    reportId: id(1),
    expectedVersion: 1,
    content: row.content,
    status: "approved",
  });
  expect(db.rpc).toHaveBeenCalledOnce();
});
it.each([
  "suffix",
  "replacement",
  "person",
  "time",
  "missing",
  "photo",
  "version",
  "screening",
  "source",
  "checkbox",
])("rejects changed evidence: %s", async (which) => {
  const obs = structuredClone(observation),
    original = structuredClone(photo),
    s = row.content.sections[0];
  if (which === "suffix") s.text += "\nUbekræftet artsfund af odder";
  if (which === "replacement") s.text = "Der er konstateret odder.";
  if (which === "person") obs.watercourse_observation_reviews.approved_by = id(8);
  if (which === "time") obs.watercourse_observation_reviews.approved_at = "2026-12-05T00:00:00Z";
  if (which === "photo") original.sha256 = "b".repeat(64);
  if (which === "version") original.uploaded_at = "2026-12-02T10:00:00Z";
  if (which === "screening") obs.determination_level = "species_suggestion";
  if (which === "source") s.sourceIds = [];
  if (which === "checkbox") s.reviewed = false;
  tables.watercourse_observations = which === "missing" ? [] : [obs];
  tables.reviewed_report_media_sources = [original];
  await blocked(await read(), /Observationen/);
  await expect(
    saveReportDocument({
      organizationId: "org",
      projectId: "project",
      reportId: id(1),
      expectedVersion: 1,
      content: row.content,
      status: "approved",
    }),
  ).rejects.toThrow();
  expect(db.rpc).not.toHaveBeenCalled();
});
it("keeps editable prose in draft and refuses promotion by changing status", async () => {
  row.status = "draft";
  row.content.sections[0].text = "Undersøg spor ved broen.";
  row.content.sections[0].reviewed = false;
  const r = await read();
  expect(reportLines(r).join(" ")).toContain("KLADDE");
  r.status = "approved";
  r.content.sections[0].reviewed = true;
  await blocked(r, /Observationen/);
});
it("keeps a frozen job card in draft ZIP, rejects replacement even after cloning", async () => {
  row.status = "draft";
  row.content.workOrderApproval = {
    actionId: id(8),
    submissionId: id(9),
    submissionVersion: 2,
    reviewId: id(10),
    basisHash: "a".repeat(64),
  };
  const section = row.content.sections[0];
  section.id = "job-card:" + id(3);
  section.basis = "documented";
  section.reviewed = false;
  section.sourceIds = [(row.content.sources[0].id = "task-original:" + id(2))];
  const r = await read();
  await expect(buildWorkOrderReportPackage(r)).rejects.toThrow(/kildebevis/);
  const proof = {
    actor: id(7),
    reviewer: id(5),
    reviewedAt: "2026-12-02T10:00:00Z",
    basisHash: "a".repeat(64),
    revisionId: r.id,
    originalCount: 1,
    status: "draft",
    submissionId: id(9),
    reviewId: id(10),
  };
  db.rpc.mockResolvedValue({ data: proof, error: null });
  await verifyJobReport(r, id(7), "org", "project");
  const bytes = Buffer.from(await buildWorkOrderReportPackage(r));
  for (const marker of [text, id(5), photo.sha256, '"status": "draft"'])
    expect(bytes.includes(Buffer.from(marker))).toBe(true);
  db.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
  await expect(buildWorkOrderReportPackage(r)).rejects.toThrow(/bekræftes/);
  await expect(generateReportFile(r, "pdf")).rejects.toThrow(/bekræftes/);
  r.content.sections[0].text = "Ubekræftet artsfund af odder";
  await blocked(r, /Observationen/);
  await blocked(structuredClone(r), /Observationen/);
});
