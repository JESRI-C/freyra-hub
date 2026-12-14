import { z } from "zod";

// freyra.photo.v1 demo-1. Compare only against the independently authorized submission.
const job = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const response = z
  .object({
    schema: z.literal("freyra.photo.v1"),
    job_id: job,
    revision,
    photo_sha256: checksum,
    model_version: z.literal("demo-1"),
    suggestion: z.enum(["review", "no_signal", "unavailable"]),
    score: z.number().finite().min(0).max(1).nullable(),
    status: z.literal("experimental"),
  })
  .strict();

export type PhotoInspectionSource = { jobId: string; version: number; sha256: string };
export type PhotoHint = "review" | "no_signal" | "unavailable" | "mismatch" | "invalid";

export function photoHintFor(source: PhotoInspectionSource, input: unknown): PhotoHint {
  const result = response.safeParse(input);
  if (!result.success) return "invalid";
  const { job_id, revision, photo_sha256, suggestion, score } = result.data;
  if (source.jobId !== job_id || source.version !== revision || source.sha256 !== photo_sha256)
    return "mismatch";
  if (score === null) return suggestion === "unavailable" ? "unavailable" : "invalid";
  if (suggestion !== (score >= 0.5 ? "review" : "no_signal")) return "invalid";
  return suggestion;
}

// The file never leaves the tab. Do not retain the raw reply or feed it into a saved record.
export async function readPhotoHint(source: PhotoInspectionSource, file: File): Promise<PhotoHint> {
  if (file.size < 1 || file.size > 4096) return "invalid";
  try {
    return photoHintFor(source, JSON.parse(await file.text()));
  } catch {
    return "invalid";
  }
}
