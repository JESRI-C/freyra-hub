import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import type { ReportRevision } from "@/lib/report-document";
import { verifyRevision } from "@/lib/report-evidence";

const verification = z.object({
  revisionId: z.string().uuid(),
  status: z.literal("draft"),
  actor: z.string().uuid(),
  basisHash: z.string().regex(/^[0-9a-f]{64}$/),
  reviewId: z.string().uuid(),
  reviewer: z.string().uuid(),
  reviewedAt: z.string().datetime({ offset: true }),
  submissionId: z.string().uuid(),
  originalCount: z.number().int().positive(),
});

// Keep only the scope for a fresh RPC. A successful response is never a
// reusable grant. Serialising a report cannot transfer the user's session.
const contexts = new WeakMap<
  ReportRevision,
  {
    actor: string;
    organization: string;
    project: string;
    snapshot: string;
    reviewer: string;
    reviewedAt: string;
  }
>();

export async function recheckJobReport(selected: ReportRevision, frozen = selected) {
  const context = contexts.get(selected);
  if (!context || context.snapshot !== JSON.stringify(frozen))
    throw Error("Det aktuelle kildebevis mangler. Kontrollér aflevering og bruger igen.");
  const proof = await verifyJobReport(frozen, context.actor, context.organization, context.project);
  if (proof.reviewer !== context.reviewer || proof.reviewedAt !== context.reviewedAt) {
    contexts.delete(frozen);
    throw Error("Godkendelsen er ændret. Hent rapporten igen.");
  }
}

export async function verifyJobReport(
  saved: ReportRevision,
  actor: string,
  organization: string,
  project: string,
) {
  contexts.delete(saved);
  verifyRevision(saved);
  const snapshot = JSON.stringify(saved);
  const pin = saved.content.workOrderApproval;
  if (!pin) throw Error("Rapporten mangler en godkendt aflevering.");
  const { data, error } = await (supabase as unknown as SupabaseClient).rpc(
    "verify_job_report_export",
    {
      p_actor: actor,
      p_org: organization,
      p_project: project,
      p_document: saved.report_id,
      p_revision: saved.id,
      p_version: saved.version,
      p_content: saved.content,
    },
  );
  const result = verification.safeParse(data);
  if (
    error ||
    !result.success ||
    snapshot !== JSON.stringify(saved) ||
    result.data.actor !== actor ||
    result.data.basisHash !== pin.basisHash ||
    result.data.revisionId !== saved.id ||
    result.data.status !== saved.status ||
    result.data.reviewId !== pin.reviewId ||
    result.data.submissionId !== pin.submissionId ||
    result.data.originalCount !== saved.content.sources.length
  )
    throw Error(
      "Aflevering, originaler eller adgang kunne ikke bekræftes. Åbn den gemte version igen.",
    );
  contexts.set(saved, {
    actor,
    organization,
    project,
    snapshot,
    reviewer: result.data.reviewer,
    reviewedAt: result.data.reviewedAt,
  });
  return result.data;
}
