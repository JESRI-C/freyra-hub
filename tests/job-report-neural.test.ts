import { expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { photoHintFor } from "../src/lib/photo-inspection-hint";
import { rejectModelData } from "../src/lib/report-evidence";

it("keeps the Python analysis limited to the approved submission and outside report content", async () => {
  const dir = process.env.M3_OUTPUT!;
  const read = async (name: string) => JSON.parse(await readFile(dir + "/" + name, "utf8"));
  const audit = await read("private-model-audit.json");
  const report = await read("db-report.json");
  const n2 = JSON.parse(await readFile(process.env.M3_N2!, "utf8"));
  expect(audit.report_revision_id).toBe(report.id);
  expect(audit.execution_review.submissionId).toBe(report.content.workOrderApproval.submissionId);
  expect(audit.photos).toHaveLength(2);
  for (const { link, trial } of audit.photos) {
    const source = {
      jobId: n2.P01.job_id,
      version: report.content.workOrderApproval.submissionVersion,
      sha256: link.sha256,
    };
    const analysis = trial.analysis;
    expect(trial.human_assessment).toBeNull();
    expect(trial.deployment_approved).toBe(false);
    expect(photoHintFor(source, analysis)).toBe(analysis.suggestion);
    expect(photoHintFor({ ...source, version: 1 }, analysis)).toBe("mismatch");
    expect(photoHintFor({ ...source, jobId: "B" }, analysis)).toBe("mismatch");
    expect(photoHintFor(source, { ...analysis, model_version: "unknown" })).toBe("invalid");
    expect(photoHintFor(source, { ...analysis, score: null, suggestion: "unavailable" })).toBe(
      "unavailable",
    );
    expect(() => rejectModelData({ ...report, analysis })).toThrow(/modeldata/);
    expect(() => rejectModelData({ text: JSON.stringify(analysis) })).toThrow(/modeldata/);
    expect(() =>
      rejectModelData({ text: JSON.stringify({ suggestion: analysis.suggestion }) }),
    ).toThrow(/modeldata/);
  }
  expect(() => rejectModelData(report)).not.toThrow();
});
