import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import type { ReportRevision } from "@/lib/report-document";

const verification = z.object({
  revisionId: z.string().uuid(),
  status: z.string(),
  reviewId: z.string().uuid(),
  reviewer: z.string().uuid(),
  reviewedAt: z.string().datetime({ offset: true }),
  submissionId: z.string().uuid(),
  originalCount: z.number().int().positive(),
});

export async function verifyJobReport(
  saved: ReportRevision,
  actor: string,
  organization: string,
  project: string,
) {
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
    result.data.revisionId !== saved.id ||
    result.data.status !== saved.status ||
    result.data.reviewId !== pin.reviewId ||
    result.data.submissionId !== pin.submissionId ||
    result.data.originalCount !== saved.content.sources.length
  )
    throw Error(
      "Aflevering, originaler eller adgang kunne ikke bekræftes. Åbn den gemte version igen.",
    );
  return result.data;
}
