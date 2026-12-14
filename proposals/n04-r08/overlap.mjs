// Read-only. Compare source bytes without needing the original commit object.
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
const home = fileURLToPath(new URL(".", import.meta.url));
const root = path.resolve(process.argv[2] ?? path.join(home, "../.."));
const read = (f) => readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const relevant =
  /\b(?:report_revisions|report_documents|watercourse_observation_reviews|watercourse_observations|watercourse_versions|project_workspace_entries|reviewed_report_media_sources|report_media_sources|save_report_revision|bind_work_order_report|can_(?:read|write|manage)_project|public_draft_evidence|r08_\w+|n04_\w+)\b/i;
const paths = [
  "src/services/report-document-service.ts",
  "src/lib/report-evidence.ts",
  "src/lib/report-export.ts",
  "src/lib/workflow-report-package.ts",
  "src/components/reports/ReportWorkspace.tsx",
  "src/services/watercourse-observations.ts",
  "src/lib/project-workspace.ts",
  "src/services/project-workspace-service.ts",
  "src/components/workspace/WorkspaceEntries.tsx",
];
const dir = "supabase/migrations";
for (const file of readdirSync(path.join(root, dir)).sort()) {
  if (file.endsWith(".sql") && relevant.test(read(dir + "/" + file))) paths.push(dir + "/" + file);
}
const current = {};
for (const file of paths) {
  try {
    current[file] = createHash("sha256").update(read(file)).digest("hex");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
const expected = JSON.parse(readFileSync(path.join(home, "baseline.json"), "utf8"));
let count = 0;
for (const file of new Set([...Object.keys(expected), ...Object.keys(current)])) {
  if (expected[file] === current[file]) continue;
  console.log(!current[file] ? "missing" : !expected[file] ? "added" : "changed", file);
  count++;
}
console.log(
  "29ad274 comparison:",
  count,
  "differences in",
  Object.keys(expected).length,
  "baseline files plus relevant new SQL.",
);
if (count) process.exitCode = 2;
