import { expect } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { z } from "zod";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const compact = (value: string) => value.replace(/\s/g, "");

async function extractText(bytes: Buffer) {
  // PDF.js can transfer the input buffer. Preserve the download for the ZIP comparison.
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  try {
    const document = await loading.promise;
    let text = "";
    for (let index = 1; index <= document.numPages; index++) {
      const content = await (await document.getPage(index)).getTextContent();
      text += content.items.map((item) => ("str" in item ? item.str : "")).join(" ") + "\n";
    }
    return text;
  } finally {
    await loading.destroy();
  }
}

/** Match both downloads to the real, independently queried decisions and immutable packets. */
export async function checkWorkflowReport({
  worker,
  data,
  uploadId,
  sha256,
  secondUploadId,
  secondSha256,
  recordIds,
  correctedEvidence,
  pdf,
  files,
}: {
  worker: SupabaseClient;
  data: {
    workflow: { projectId: string; organizationId: string; actionId: string };
    field: { id: string };
    manager: { id: string };
  };
  uploadId: string;
  sha256: string;
  secondUploadId: string;
  secondSha256: string;
  recordIds: string[];
  correctedEvidence: string;
  pdf: Buffer;
  files: Map<string, Buffer>;
}) {
  const { projectId, organizationId, actionId } = data.workflow;
  const scope = { project_id: projectId, organization_id: organizationId, action_id: actionId };
  const [packets, decisions] = await Promise.all([
    worker
      .from("work_order_submission_versions")
      .select("id,version,created_by,basis_hash,execution_revision_id,note,snapshot")
      .match(scope)
      .order("version"),
    worker
      .from("work_order_lifecycle_versions")
      .select("id,status,submission_version_id,created_by")
      .match(scope)
      .eq("operation", "review")
      .order("version"),
  ]);
  if (packets.error || decisions.error) throw new Error("Cannot read synthetic report basis.");
  expect(packets.data).toMatchObject([
    { version: 1, created_by: data.field.id },
    { version: 2, created_by: data.field.id },
  ]);
  const [returned, approved] = packets.data;
  expect(decisions.data).toMatchObject([
    { status: "returned", submission_version_id: returned.id, created_by: data.manager.id },
    { status: "approved", submission_version_id: approved.id, created_by: data.manager.id },
  ]);
  const pin = {
    actionId,
    submissionId: approved.id,
    submissionVersion: 2,
    reviewId: decisions.data[1].id,
    basisHash: approved.basis_hash,
    executionRevisionId: approved.execution_revision_id,
    executionDataBasis: "synthetic",
  };
  expect(approved.basis_hash).not.toBe(returned.basis_hash);
  expect(approved.note).toBe("Syntetisk rettelse med præciseret dokumentation af stedkontrollen.");

  // Both cards originally used the same photo. Only one link changes during correction.
  expect(secondUploadId).not.toBe(uploadId);
  expect(secondSha256).not.toBe(sha256);
  const evidence = z
    .array(
      z
        .object({
          id: z.string().uuid(),
          evidence_id: z.string().uuid(),
          observation_version_id: z.string().uuid(),
          observation_snapshot: z.object({ id: z.string().uuid() }).passthrough(),
          version: z.number().int().positive(),
          reason: z.string(),
          action_id: z.literal(actionId),
          state: z.literal("attached"),
          upload_id: z.string().uuid(),
          original_snapshot: z.object({
            uploadId: z.string().uuid(),
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
            sizeBytes: z.number().int().positive(),
          }),
        })
        .passthrough(),
    )
    .length(2);
  const initial = evidence.parse(returned.snapshot.evidence);
  const links = evidence.parse(approved.snapshot.evidence);
  expect(new Set(recordIds).size).toBe(2);
  for (const packet of [initial, links]) {
    expect(packet.map((link) => link.observation_version_id).sort()).toEqual([...recordIds].sort());
    expect(new Set(packet.map((link) => link.id)).size).toBe(2);
    expect(new Set(packet.map((link) => link.evidence_id)).size).toBe(2);
  }
  for (const link of initial) {
    expect(link).toMatchObject({
      version: 1,
      upload_id: uploadId,
      original_snapshot: { uploadId, sha256 },
      observation_snapshot: { id: link.observation_version_id },
    });
  }
  expect(links.map((link) => link.version).sort()).toEqual([1, 2]);
  for (const link of links) {
    const previous = initial.find((row) => row.evidence_id === link.evidence_id);
    if (!previous) throw new Error("Correction replaced a synthetic evidence identity.");
    if (link.version === 1) {
      expect(link).toEqual(previous);
    } else {
      expect(initial.map((row) => row.id)).not.toContain(link.id);
      expect(link).toMatchObject({
        observation_version_id: previous.observation_version_id,
        upload_id: secondUploadId,
        original_snapshot: { uploadId: secondUploadId, sha256: secondSha256 },
        reason: correctedEvidence,
      });
      expect(link.observation_snapshot).toEqual(previous.observation_snapshot);
    }
  }

  const entry = (name: string) => {
    const bytes = files.get(name);
    if (!bytes?.length) throw new Error("Missing synthetic report file: " + name);
    return bytes;
  };
  const json = (name: string) => JSON.parse(entry(name).toString("utf8"));
  const report = json("rapportversion.json");
  expect(report).toMatchObject({ version: 1, status: "draft" });
  expect(report.content.workOrderApproval).toEqual(pin);
  expect(json("inputversioner.json")).toEqual(pin);
  const sources = json("originalreferencer.json");
  expect(sources).toEqual(report.content.sources);
  expect(sources).toHaveLength(2);
  const expected = [
    "rapport.pdf",
    "rapportversion.json",
    "inputversioner.json",
    "originalreferencer.json",
    "LAES_MIG.txt",
  ];
  for (const link of links) {
    const id = "task-original:" + link.id;
    expect(sources).toContainEqual(
      expect.objectContaining({
        id,
        checksum: link.original_snapshot.sha256,
        title: "Originalfoto " + link.upload_id,
        version: String(link.version),
      }),
    );
    expect(report.content.sections).toContainEqual(
      expect.objectContaining({
        id: "job-card:" + link.observation_version_id,
        sourceIds: [id],
      }),
    );
    const name = "originaler/" + link.id + ".jpg";
    expected.push(name);
    const original = entry(name);
    expect(original.length).toBe(link.original_snapshot.sizeBytes);
    expect(original.readUInt16BE(0)).toBe(0xffd8);
    expect(digest(original)).toBe(link.original_snapshot.sha256);
  }
  expect([...files.keys()].sort()).toEqual([...expected, "manifest.json"].sort());
  const manifest = json("manifest.json");
  expect(manifest).toMatchObject({
    schema: "freyra.work-order-report-package/v2",
    reportId: report.report_id,
    revisionId: report.id,
    version: report.version,
  });
  expect(manifest.files).toHaveLength(expected.length);
  for (const name of expected) {
    const bytes = entry(name);
    expect(manifest.files).toContainEqual({ name, bytes: bytes.length, sha256: digest(bytes) });
  }
  expect(digest(entry("rapport.pdf"))).toBe(digest(pdf));

  const text = await extractText(pdf);
  expect(text).toContain("Syntetisk dokumentationsjob");
  expect(text).toContain("Fiktiv feltkunde");
  expect(text).toContain("Fiktiv feltkontakt");
  expect(text).toContain("FIKTIV-FELT-REF");
  expect(text).toContain("Syntetisk stedkontrol");
  expect(text).toContain("Syntetisk afslutningskontrol");
  expect(text).toMatch(/Antal:\s*0/);
  expect(text).toMatch(/Kontrolleret:\s*Nej/);
  expect(text).toMatch(/Syntetiske prøvedata/i);
  const body = compact(text);
  expect(body).toContain("Afleveringsversion2Aflevering" + approved.id);
  expect(body).toContain(compact(approved.note));
  expect(body).toContain("Opgave" + actionId);
  expect(body).toContain("Gennemgang" + pin.reviewId);
  expect(body).toContain("Kontrolsum" + pin.basisHash);
  expect(body).not.toContain(returned.id);
  expect(body).not.toContain(returned.basis_hash);
  // The PDF source register must pair each reference with its own checksum.
  expect(body.split("OriginalSHA-256:")).toHaveLength(3);
  for (const link of links) {
    const heading = "task-original:" + link.id + ":Originalfoto" + link.upload_id;
    const parts = body.split(heading);
    expect(parts).toHaveLength(2);
    expect(parts[1].match(/OriginalSHA-256:([a-f0-9]{64})/)?.[1]).toBe(
      link.original_snapshot.sha256,
    );
  }
}
