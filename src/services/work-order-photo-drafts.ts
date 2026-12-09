import { FIELD_OFFLINE_DB, type OfflinePhotoItem } from "@/lib/field-offline";
import { WorkOrderActionIdSchema } from "@/lib/work-order-access";
import type { PhotoPoint } from "@/lib/field-photo-position";
import { openFieldOfflineStore } from "./field-offline-store";
import { drainFieldOfflineQueue, OfflineSyncError } from "./field-offline-sync";
import { fetchPhotoRoom, type PhotoRoom } from "./work-order-photo-room";

export function openRoomDraftStore(actionId: string, factory: IDBFactory = indexedDB) {
  // Reuse the transactional blob store and receipt validation. Each photo room has
  // a separate queue so a municipal session never drains another job or field pack.
  return openFieldOfflineStore(
    factory,
    FIELD_OFFLINE_DB + "-shared-" + WorkOrderActionIdSchema.parse(actionId).toLowerCase(),
  );
}
type DraftStore = Awaited<ReturnType<typeof openRoomDraftStore>>;
export async function saveRoomDraft(
  actor: string,
  room: PhotoRoom,
  file: File,
  title: string,
  note: string,
  position: PhotoPoint | null,
) {
  const { prepareOfflinePhoto } = await import("./field-offline-service");
  const item = await prepareOfflinePhoto(actor, room.projectId, file, title, note, {
    schema: "freyra.field-photo-work-order/v1",
    organizationId: room.organizationId,
    actionId: room.actionId,
    planVersionId: room.planId,
  });
  if (position) {
    item.payload.capture.initialPosition = position;
    item.payload.capture.correctionReason = "Telefonens position ved registrering";
  }
  const store = await openRoomDraftStore(room.actionId);
  try {
    await store.enqueue(item, file);
  } finally {
    store.close();
  }
  return item.id;
}
export async function pendingRoomDrafts(store: DraftStore, actor: string, actionId: string) {
  const all = await store.items(actor);
  return all.filter(
    (row): row is OfflinePhotoItem =>
      row.kind === "photo" &&
      row.actorId === actor &&
      row.payload.workOrder?.actionId === actionId &&
      row.state !== "complete",
  );
}
export async function syncRoomDrafts(
  store: DraftStore,
  actor: string,
  actionId: string,
  signal: AbortSignal,
  progress?: (id: string, n: number) => void,
) {
  let room: PhotoRoom | undefined;
  return drainFieldOfflineQueue(
    store,
    actor,
    {
      isCurrent: () => !signal.aborted,
      online: () => navigator.onLine !== false,
      authorize: async (owner, projectId) => {
        if (owner !== actor) throw new OfflineSyncError("blocked");
        room = await fetchPhotoRoom(actor, actionId);
        if (room.projectId !== projectId || room.actionId !== actionId || !room.canUpload)
          throw new OfflineSyncError("blocked");
      },
      sendJob: async () => {
        throw new OfflineSyncError("blocked");
      },
      sendPhoto: async (item, file, transferSignal, onProgress) => {
        if (
          !room ||
          item.actorId !== actor ||
          item.projectId !== room.projectId ||
          item.payload.workOrder?.actionId !== actionId ||
          item.payload.workOrder.organizationId !== room.organizationId
        )
          throw new OfflineSyncError("blocked");
        const { uploadFieldPhoto } = await import("./field-photo-upload-service");
        return uploadFieldPhoto({
          projectId: item.projectId,
          uploadId: item.id,
          file,
          payload: item.payload,
          expectedActorId: actor,
          signal: transferSignal,
          onProgress,
          ...(room.scopedContributor ? { contribution: true as const } : {}),
        });
      },
      progress,
    },
    signal,
  );
}
