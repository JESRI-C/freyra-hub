import {
  FieldPhotoUploadPayload,
  FieldPhotoWorkOrderSchema,
  type FieldPhotoWorkOrder,
} from "@/lib/field-photo-upload";
import { OfflineItemSchema, type OfflinePhotoItem } from "@/lib/field-offline";
import { sha256, readOriginalMetadata } from "./monitoring/drone-ingest";

export function initialQueueItem(actorId: string, projectId: string, now: number) {
  return {
    id: crypto.randomUUID(),
    actorId,
    projectId,
    createdAt: now,
    updatedAt: now,
    state: "queued" as const,
    attempts: 0,
    nextAttemptAt: 0,
    leaseId: null,
    leaseUntil: 0,
    lastError: null,
    dependsOn: null,
    receipt: null,
  };
}
export async function prepareOfflinePhoto(
  actorId: string,
  projectId: string,
  file: File,
  title: string,
  description: string,
  workOrder?: FieldPhotoWorkOrder,
): Promise<OfflinePhotoItem> {
  // Freeze the selected task before any asynchronous metadata/hash operation.
  const context = workOrder ? FieldPhotoWorkOrderSchema.parse(workOrder) : undefined;
  const metadata = await readOriginalMetadata(file);
  const original =
    metadata.latitude !== null && metadata.longitude !== null
      ? { lat: metadata.latitude, lng: metadata.longitude }
      : null;
  const payload = FieldPhotoUploadPayload.parse({
    title,
    description: description || null,
    category: "field_photo",
    tags: [],
    originalName: file.name,
    sha256: await sha256(file),
    sizeBytes: file.size,
    mimeType: file.type,
    capturedAt: metadata.capturedAt,
    ...(context ? { workOrder: context } : {}),
    capture: {
      schema: "freyra.field-photo/v1",
      originalPosition: original,
      initialPosition: original,
      correctionReason: "",
    },
  });
  return OfflineItemSchema.parse({
    ...initialQueueItem(actorId, projectId, Date.now()),
    kind: "photo",
    payload,
    fileLastModified: file.lastModified,
    originalBytes: file.size,
  }) as OfflinePhotoItem;
}
