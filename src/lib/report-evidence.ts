import type { ReportContent, ReportRevision } from "./report-document";

// A work-order review covers execution. Only the server's frozen job card may
// supply its text. A serialised report cannot grant itself that provenance.
const snapshots = new WeakMap<ReportRevision, string>();
export function rememberStoredRevision(row: ReportRevision) {
  snapshots.set(row, JSON.stringify(row));
  return row;
}
export function observationSection(content: ReportContent) {
  if (content.workflowSnapshot || content.workOrderApproval) return;
  return content.sections.find(
    (s) =>
      s.id === "section-4" &&
      s.text.trim() &&
      (s.basis === "observed" || s.basis === "documented") &&
      (content.templateId === "watercourse" || s.sourceIds.some((id) => id.startsWith("media:"))),
  );
}
export function verifyRevision(row: ReportRevision, content = row.content) {
  const review = content.workflowSnapshot?.review;
  if (
    review?.decision === "accepted" &&
    (Object.keys(review.sectionTexts).length !== content.sections.length ||
      content.sections.some((section) => review.sectionTexts[section.id] !== section.text))
  )
    throw new Error("Observationen er ændret efter den faglige gennemgang.");
  const saved = snapshots.get(row);
  if (
    saved !== undefined
      ? saved !== JSON.stringify({ ...row, content })
      : content.sections.some((s) => s.id.startsWith("job-card:")) ||
        (row.status === "approved" && observationSection(content))
  ) {
    throw new Error("Observationen svarer ikke til den gemte version. Hent rapporten igen.");
  }
}
// Reject protocol fields in objects and in JSON embedded in narrative text.
// A score or the ordinary word "suggestion" in prose is not a model response.
export function rejectModelData(input: unknown) {
  const pending = [input],
    seen = new Set<object>();
  const fail = () => {
    throw new Error("Fjern modeldata fra rapporten. Brug den faglige vurdering.");
  };
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (/freyra\.photo\.v\d/i.test(value)) fail();
      if (!value.includes('"')) continue;
      const decoded = value
        .replace(/\\+(['"])/g, "$1")
        .replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      if (
        /"(?:suggestion|model_version|photo_sha256)"\s*:/.test(decoded) ||
        (/"status"\s*:\s*"experimental"/.test(decoded) && /"score"\s*:/.test(decoded))
      )
        fail();
    }
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (
      "suggestion" in value ||
      "model_version" in value ||
      "photo_sha256" in value ||
      ("status" in value && value.status === "experimental" && "score" in value) ||
      ("schema" in value &&
        typeof value.schema === "string" &&
        value.schema.startsWith("freyra.photo."))
    )
      fail();
    for (const child of Object.values(value)) pending.push(child);
  }
}
