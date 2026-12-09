import { z } from "zod";
import { createActorBoundSupabaseClient } from "@/lib/supabase/client";
import { WorkOrderActionIdSchema } from "@/lib/work-order-access";
import { PhotoPointSchema } from "@/lib/field-photo-position";
import { FieldPhotoUuid } from "@/lib/field-photo-upload";

const role = z.enum(["municipality", "site_manager"]);
export type ContributorRole = z.infer<typeof role>;
export const contributorLabels = { municipality: "Kommune", site_manager: "Byggeledelse" };
const room = z.object({
  actionId: WorkOrderActionIdSchema,
  projectId: FieldPhotoUuid,
  organizationId: FieldPhotoUuid,
  title: z.string(),
  projectName: z.string(),
  planId: FieldPhotoUuid.nullable(),
  canUpload: z.boolean(),
  scopedContributor: z.boolean(),
});
export type PhotoRoom = z.infer<typeof room>;
const photo = z.object({
  id: FieldPhotoUuid,
  title: z.string(),
  note: z.string().nullable(),
  captured_at: z.string().nullable(),
  registered_at: z.string(),
  position: PhotoPointSchema.nullable(),
  observed_position: PhotoPointSchema.nullable(),
  position_note: z.string().nullable(),
  contributor_id: FieldPhotoUuid,
  contributor_name: z.string().nullable(),
  contributor_role: role.nullable(),
  storage_path: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type PhotoEntry = z.infer<typeof photo>;
const phase = z.enum(["before", "during", "after"]);
export type PhotoPhase = z.infer<typeof phase>;
export const photoPhaseLabels = {
  before: "Før arbejdet",
  during: "Under arbejdet",
  after: "Efter arbejdet",
};
const seriesJob = z.object({
  action_id: WorkOrderActionIdSchema,
  project_id: FieldPhotoUuid,
  title: z.string(),
  checkpoint: z.string().nullable(),
  phase: phase.nullable(),
  submission_id: FieldPhotoUuid.nullable(),
  submission_version: z.number().int().positive().nullable(),
});
export type PhotoSeriesJob = z.infer<typeof seriesJob>;
export type SeriesPhoto = PhotoEntry & { job?: PhotoSeriesJob };
interface RpcClient {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { code?: string } | null;
  }>;
}
async function rpc(actor: string, name: string, args: Record<string, unknown>) {
  const client: RpcClient = createActorBoundSupabaseClient(actor) as unknown as RpcClient;
  const { data, error } = await client.rpc(name, args);
  if (error?.code === "42501")
    throw new Error("Du har ikke adgang til opgavens fotodokumentation.");
  if (error?.code === "22023")
    throw new Error("Kontrollér e-mail og rolle. Personen skal have en bekræftet GoFreyra-konto.");
  if (error) throw new Error("Fotodokumentationen kunne ikke hentes eller gemmes. Prøv igen.");
  return data;
}
export async function fetchPhotoInvitations(actor: string) {
  return z
    .array(
      z.object({
        action_id: WorkOrderActionIdSchema,
        title: z.string(),
        project_name: z.string(),
        contributor_role: role,
      }),
    )
    .parse(await rpc(actor, "list_work_order_photo_rooms", {}));
}
export async function fetchPhotoRoom(actor: string, actionId: string) {
  const result = room.parse(
    await rpc(actor, "get_work_order_photo_room", { p_action_id: actionId }),
  );
  if (result.actionId !== actionId) throw new Error("Opgaven kunne ikke bekræftes.");
  return result;
}
export async function fetchRoomPhotos(
  actor: string,
  context: Pick<PhotoRoom, "actionId" | "projectId">,
) {
  const photos: PhotoEntry[] = [];
  let after: string | null = null;
  for (;;) {
    const rows: PhotoEntry[] = z.array(photo).parse(
      await rpc(actor, "list_work_order_photo_entries", {
        p_action_id: context.actionId,
        p_after: after,
        p_limit: 100,
      }),
    );
    for (const entry of rows) {
      if (
        entry.storage_path !== context.projectId + "/field-uploads/" + entry.id + "/original" ||
        (after && entry.id <= after)
      )
        throw new Error("Fotoets reference kunne ikke bekræftes.");
      photos.push(entry);
      after = entry.id;
    }
    if (rows.length < 100) break;
  }
  return photos.sort(photoChronology);
}
function photoChronology(a: PhotoEntry, b: PhotoEntry) {
  return (
    Date.parse(a.captured_at ?? a.registered_at) - Date.parse(b.captured_at ?? b.registered_at) ||
    a.id.localeCompare(b.id)
  );
}
export async function fetchSeriesJobs(actor: string, actionId: string, sameCheckpoint: boolean) {
  return z.array(seriesJob).parse(
    await rpc(actor, "list_work_order_photo_series", {
      p_action_id: actionId,
      p_same_checkpoint: sameCheckpoint,
    }),
  );
}
export async function fetchSeriesPhotos(
  actor: string,
  context: PhotoRoom,
  sameCheckpoint: boolean,
) {
  const jobs = await fetchSeriesJobs(actor, context.actionId, sameCheckpoint);
  if (
    !jobs.some((job) => job.action_id === context.actionId) ||
    jobs.some((job) => job.project_id !== context.projectId)
  )
    throw new Error("Fotologgens sagsreference kunne ikke bekræftes.");
  const entries: SeriesPhoto[] = [];
  // Bound concurrent photo reads on larger municipal cases.
  for (let offset = 0; offset < jobs.length; offset += 6) {
    const groups = await Promise.all(
      jobs.slice(offset, offset + 6).map(async (job) => {
        const photos = await fetchRoomPhotos(actor, {
          actionId: job.action_id,
          projectId: job.project_id,
        });
        return photos.map((photo) => ({ ...photo, job }));
      }),
    );
    entries.push(...groups.flat());
  }
  return { jobs, entries: entries.sort(photoChronology) };
}
export async function setPhotoCheckpoint(
  actor: string,
  actionId: string,
  checkpoint: string,
  value: PhotoPhase,
) {
  await rpc(actor, "set_work_order_photo_checkpoint", {
    p_action_id: actionId,
    p_checkpoint: checkpoint.trim(),
    p_phase: value,
  });
}
export async function getRoomPhotoUrl(actor: string, entry: PhotoEntry) {
  const { data, error } = await createActorBoundSupabaseClient(actor)
    .storage.from("project-media")
    .createSignedUrl(entry.storage_path, 300);
  if (error || !data?.signedUrl) throw new Error("Billedet kunne ikke åbnes.");
  return data.signedUrl;
}
export async function listPhotoContributors(actor: string, actionId: string) {
  return z
    .array(z.object({ email: z.string(), contributor_role: role }))
    .parse(await rpc(actor, "list_work_order_photo_contributors", { p_action_id: actionId }));
}
export async function setPhotoContributor(
  actor: string,
  actionId: string,
  email: string,
  contributorRole: ContributorRole | null,
) {
  await rpc(actor, "set_work_order_photo_contributor", {
    p_action_id: actionId,
    p_email: email.trim(),
    p_role: contributorRole,
  });
}
