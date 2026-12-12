import { expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readZip } from "../e2e/read-zip";
import { buildWorkOrderReportPackage } from "../src/lib/workflow-report-package";
import { generateReportFile } from "../src/lib/report-export";
import { validateReportRevision, type ReportRevision } from "../src/lib/report-document";
import { getReportRevisions } from "../src/services/report-document-service";
import { verifyJobReport } from "../src/services/verify-job-report";

const client = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: client }));

const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

it("N2 field originals and the database-bound job report match in both delivery formats", async () => {
  const out = process.env.M3_OUTPUT!;
  const proofs = JSON.parse(await readFile(out + "/db-checks.json", "utf8"));
  const raw: ReportRevision = JSON.parse(await readFile(out + "/db-report.json", "utf8"));
  const { project_id: project, organization_id: org } = proofs.joins[0];
  // Use the application's actual row parser and provenance guard on data from PostgreSQL.
  await expect(buildWorkOrderReportPackage(raw)).rejects.toThrow(/gemte version/);
  client.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "report_documents" ? { id: raw.report_id } : null,
      }),
      order: async () => ({ data: table === "report_revisions" ? [structuredClone(raw)] : [] }),
    };
    return query;
  });
  client.rpc.mockResolvedValue({ data: proofs.approval, error: null });
  const load = async () => (await getReportRevisions(org, project, raw.report_id))[0];
  const report = await load();
  expect(report).toEqual(raw);
  expect(await verifyJobReport(report, proofs.approval.reviewer, org, project)).toEqual(
    proofs.approval,
  );
  expect(client.rpc).toHaveBeenCalledWith("verify_job_report_export", {
    p_actor: proofs.approval.reviewer,
    p_org: org,
    p_project: project,
    p_document: raw.report_id,
    p_version: raw.version,
    p_revision: raw.id,
    p_content: raw.content,
  });
  for (const key of [
    "actor",
    "basisHash",
    "revisionId",
    "submissionId",
    "reviewId",
    "originalCount",
    "status",
    "reviewer",
    "reviewedAt",
  ]) {
    client.rpc.mockResolvedValueOnce({ data: { ...proofs.approval, [key]: null }, error: null });
    await expect(verifyJobReport(report, proofs.approval.reviewer, org, project)).rejects.toThrow(
      /bekræftes/,
    );
  }
  expect(proofs.approval).toMatchObject({
    revisionId: report.id,
    originalCount: 2,
    status: "draft",
  });
  const pin = report.content.workOrderApproval!;
  const photos = await Promise.all(
    report.content.sources.map(async (source) => {
      const row = proofs.joins.find(
        (x: { report_source_id: string }) => x.report_source_id === source.id,
      );
      const bytes = await readFile(process.env.M3_FIELD! + "/" + row.fixture_upload_alias + ".png");
      expect(hash(bytes)).toBe(row.sha256);
      expect(row.sha256).toBe(source.checksum);
      return { bytes, id: row.evidence_version_id, sha256: hash(bytes) };
    }),
  );
  validateReportRevision(report.content, report.status);
  const frozen = await load();
  await expect(buildWorkOrderReportPackage(frozen)).rejects.toThrow(/kildebevis/);
  const verify = (row: ReportRevision) => verifyJobReport(row, proofs.approval.actor, org, project);
  await verify(report);
  await verify(frozen);
  const standalone = await generateReportFile(frozen, "pdf");
  const sign = async (evidenceId: string) => {
    const photo = photos.find((p) => p.id === evidenceId);
    if (!photo) throw new Error("Ukendt job eller foto");
    return { url: "https://photo.invalid/" + evidenceId, sha256: photo.sha256 };
  };
  vi.stubGlobal("fetch", async (url: string) => {
    const photo = photos.find((p) => "https://photo.invalid/" + p.id === url);
    if (!photo) throw new Error("Uventet fil");
    return new Response(new Uint8Array(photo.bytes), { headers: { "content-type": "image/png" } });
  });
  try {
    const prepared = await load();
    await verify(prepared);
    const withdrawn = { data: null, error: { code: "42501" } };
    client.rpc.mockResolvedValueOnce(withdrawn);
    const neverSign = vi.fn(sign);
    await expect(buildWorkOrderReportPackage(prepared, neverSign)).rejects.toThrow(/bekræftes/);
    expect(neverSign).not.toHaveBeenCalled();
    // Both verified originals have arrived. Lose access at final delivery.
    for (const late of [
      withdrawn,
      { data: { ...proofs.approval, actor: raw.id }, error: null },
      { data: { ...proofs.approval, status: "approved" }, error: null },
    ]) {
      await verify(prepared);
      client.rpc
        .mockResolvedValueOnce({ data: proofs.approval })
        .mockResolvedValueOnce({ data: proofs.approval })
        .mockResolvedValueOnce(late);
      const signed = vi.fn(sign);
      await expect(buildWorkOrderReportPackage(prepared, signed)).rejects.toThrow(/bekræftes/);
      expect(signed).toHaveBeenCalledTimes(2);
    }
    await verify(prepared);
    client.rpc.mockResolvedValueOnce(withdrawn);
    await expect(generateReportFile(prepared, "pdf")).rejects.toThrow(/bekræftes/);
    const exportStarted = buildWorkOrderReportPackage(report, sign);
    report.content.title = "Job B · skal ikke med";
    report.content.sections[0].text = "Job C · skal heller ikke med";
    report.content.sources[0].title = "En anden kilde";
    report.content.workOrderApproval!.submissionVersion = 3;
    const zip = await exportStarted;
    const files = readZip(Buffer.from(zip));
    const originals = photos.map((p) => "originaler/" + p.id + ".png");
    expect([...files.keys()].sort()).toEqual(
      [
        "rapport.pdf",
        "rapportversion.json",
        "inputversioner.json",
        "originalreferencer.json",
        "LAES_MIG.txt",
        "manifest.json",
        ...originals,
      ].sort(),
    );
    const json = (name: string) => JSON.parse(files.get(name)!.toString());
    expect(json("rapportversion.json")).toEqual(frozen);
    expect(json("inputversioner.json")).toEqual(frozen.content.workOrderApproval);
    expect(json("originalreferencer.json")).toEqual(frozen.content.sources);
    expect(hash(files.get("rapport.pdf")!)).toEqual(hash(standalone.bytes));
    expect(hash(await buildWorkOrderReportPackage(frozen, sign))).toEqual(hash(zip));
    for (const [i, photo] of photos.entries()) {
      expect(hash(files.get(originals[i])!)).toEqual(photo.sha256);
      expect(files.get(originals[i])!.equals(photo.bytes)).toBe(true);
    }
    const archiveManifest = json("manifest.json");
    expect(archiveManifest).toMatchObject({
      schema: "freyra.work-order-report-package/v2",
      reportId: frozen.report_id,
      revisionId: frozen.id,
      version: 1,
    });
    expect(archiveManifest.files).toHaveLength(7);
    for (const [name, bytes] of files) {
      if (name === "manifest.json") continue;
      expect(archiveManifest.files).toContainEqual({
        name,
        bytes: bytes.length,
        sha256: hash(bytes),
      });
    }
    const doc = getDocument({ data: new Uint8Array(standalone.bytes), useSystemFonts: false });
    let text = "";
    let numPages = 0;
    try {
      const pdf = await doc.promise;
      numPages = pdf.numPages;
      for (let i = 1; i <= numPages; i++) {
        const page = await (await pdf.getPage(i)).getTextContent();
        text += page.items.map((v) => ("str" in v ? v.str : "")).join("");
      }
    } finally {
      await doc.destroy();
    }
    await writeFile(out + "/text.txt", text);
    const compact = text.replace(/\s/g, "");
    if (proofs.field === "2.4.1") {
      expect(proofs.projectionApproved).toBe(false);
      expect(compact).not.toContain(proofs.projection);
      const register = compact.split("Kilderegister").at(-1)!;
      const [p2, p1] = frozen.content.sources;
      expect([p2.version, p1.version]).toEqual(["1", "2"]);
      const startP1 = register.indexOf(p1.id);
      expect(startP1).toBeGreaterThan(register.indexOf(p2.id));
      for (const [source, paragraph] of [
        [p2, register.slice(0, startP1)],
        [p1, register.slice(startP1)],
      ] as const) {
        expect(paragraph).toContain(source.id);
        expect(paragraph).toContain("version:" + source.version);
        expect(paragraph).toContain(source.checksum);
      }
    }
    for (const part of [
      "PrøveparkNord",
      "Afleveringsversion2",
      "Aflevering" + pin.submissionId,
      "Gennemgang" + pin.reviewId,
      "Kontrolsum" + pin.basisHash,
      "25minutter",
      "GPS:Mangler",
      "KLADDE",
      "Registreringsversion2",
      "N2,station120-180m",
      ...photos.map((p) => "OriginalSHA-256:" + p.sha256),
    ])
      expect(compact).toContain(part);
    expect(compact).not.toMatch(
      /JobB|JobC|Afleveringsversion3|experimental|model_version|suggestion|demo-1/,
    );
    await expect(
      buildWorkOrderReportPackage(frozen, async (id) => ({
        ...(await sign(id)),
        sha256: "0".repeat(64),
      })),
    ).rejects.toThrow(/kontrolsum/);
    await expect(
      buildWorkOrderReportPackage(frozen, async (id) => ({
        ...(await sign(id)),
        url: "https://photo.invalid/" + photos[1].id,
      })),
    ).rejects.toThrow(/kontrolsum/);
    await writeFile(out + "/proevepark.pdf", standalone.bytes);
    await writeFile(out + "/proevepark.zip", zip);
    await writeFile(
      out + "/proevepark.json",
      JSON.stringify(
        {
          synthetic: true,
          localFixture: true,
          simulatedPhotoService: true,
          releaseApproved: false,
          node: process.version,
          reportStatus: frozen.status,
          submission: frozen.content.workOrderApproval!.submissionVersion,
          pdf: { pages: numPages, sha256: hash(standalone.bytes) },
          zip: { files: files.size, sha256: hash(zip) },
          validatedManifest: archiveManifest.files,
          note: "Lokalt eksportforsøg med simuleret godkendelse og billedhentning.",
        },
        null,
        2,
      ),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
