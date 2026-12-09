import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  openRoomDraftStore,
  pendingRoomDrafts,
  saveRoomDraft,
  syncRoomDrafts,
} from "../work-order-photo-drafts";
import type { PhotoRoom } from "../work-order-photo-room";
import type { uploadFieldPhoto } from "../field-photo-upload-service";

const spies = vi.hoisted(() => ({ fetch: vi.fn(), upload: vi.fn() }));
vi.mock("../work-order-photo-room", () => ({ fetchPhotoRoom: spies.fetch }));
vi.mock("../field-photo-upload-service", () => ({ uploadFieldPhoto: spies.upload }));
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const actor = id(1),
  other = id(2);
const room: PhotoRoom = {
  actionId: id(3),
  projectId: id(4),
  organizationId: id(5),
  planId: id(6),
  title: "Tilsyn",
  projectName: "Bæk",
  canUpload: true,
  scopedContributor: true,
};
const file = () =>
  new File(["original bytes"], "beskyttet-brink.jpg", {
    type: "image/jpeg",
    lastModified: 1700000000000,
  });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("navigator", { onLine: true });
  spies.fetch.mockResolvedValue(room);
});
afterEach(() => vi.unstubAllGlobals());
it("reopens the original and retries under the same id after the receipt connection is lost", async () => {
  const objectId = id(20),
    now = new Date().toISOString();
  const objects = new Set<string>();
  spies.upload.mockImplementation(async (input: Parameters<typeof uploadFieldPhoto>[0]) => {
    objects.add(input.uploadId);
    if (spies.upload.mock.calls.length === 1) throw new Error("network interrupted after receipt");
    return {
      upload: {
        id: input.uploadId,
        project_id: room.projectId,
        created_by: actor,
        created_at: now,
        storage_path: room.projectId + "/field-uploads/" + input.uploadId + "/original",
        payload: input.payload,
        received_at: now,
        object_id: objectId,
        object_version: "one",
        object_updated_at: now,
        captured_action_id: room.actionId,
        captured_organization_id: room.organizationId,
        captured_plan_version_id: room.planId,
      },
      receipt: {
        upload_id: input.uploadId,
        project_id: room.projectId,
        object_id: objectId,
        object_version: "one",
        object_updated_at: now,
        sha256: input.payload.sha256,
        size_bytes: input.payload.sizeBytes,
        status: "verified",
        verified_by: actor,
        verified_at: now,
        validator_version: "stream-sha256/v1",
      },
    };
  });
  const uploadId = await saveRoomDraft(actor, room, file(), "Afmærkning", "Tilsynsnotat", {
    lat: 55,
    lng: 10,
  });
  const first = await openRoomDraftStore(room.actionId);
  expect(await syncRoomDrafts(first, actor, room.actionId, new AbortController().signal)).toBe(0);
  expect((await pendingRoomDrafts(first, actor, room.actionId))[0]).toMatchObject({
    id: uploadId,
    state: "retry",
  });
  first.close();
  const reopened = await openRoomDraftStore(room.actionId);
  try {
    const original = await reopened.original(actor, uploadId);
    expect(await original?.text()).toBe("original bytes");
    expect(await pendingRoomDrafts(reopened, other, room.actionId)).toHaveLength(0);
    expect(await reopened.original(other, uploadId)).toBeNull();
    const otherJob = await openRoomDraftStore(id(7));
    expect(await pendingRoomDrafts(otherJob, actor, id(7))).toHaveLength(0);
    otherJob.close();
    await reopened.retry(actor, uploadId);
    // New job instructions do not rewrite the capture taken under the original plan.
    spies.fetch.mockResolvedValue({ ...room, planId: id(8) });
    expect(await syncRoomDrafts(reopened, actor, room.actionId, new AbortController().signal)).toBe(
      1,
    );
    expect(await pendingRoomDrafts(reopened, actor, room.actionId)).toHaveLength(0);
    expect(await reopened.original(actor, uploadId)).toBeNull();
    const [firstRequest, secondRequest] = spies.upload.mock.calls.map(
      ([x]) => x as Parameters<typeof uploadFieldPhoto>[0],
    );
    expect(secondRequest.payload).toEqual(firstRequest.payload);
    expect(secondRequest).toMatchObject({
      uploadId,
      expectedActorId: actor,
      contribution: true,
      payload: {
        description: "Tilsynsnotat",
        workOrder: { actionId: room.actionId, planVersionId: room.planId },
        capture: { originalPosition: null, initialPosition: { lat: 55, lng: 10 } },
      },
    });
    expect(await secondRequest.file.text()).toBe("original bytes");
    expect(secondRequest.file.lastModified).toBe(1700000000000);
    expect(objects.size).toBe(1);
    expect(await syncRoomDrafts(reopened, actor, room.actionId, new AbortController().signal)).toBe(
      0,
    );
    expect(spies.upload).toHaveBeenCalledTimes(2);
  } finally {
    reopened.close();
  }
}, 30000);
it("retains a municipal original when offline or access is revoked before sending", async () => {
  const uploadId = await saveRoomDraft(actor, room, file(), "Brink", "", null);
  const reopened = await openRoomDraftStore(room.actionId);
  try {
    vi.stubGlobal("navigator", { onLine: false });
    expect(await syncRoomDrafts(reopened, actor, room.actionId, new AbortController().signal)).toBe(
      0,
    );
    expect(spies.fetch).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { onLine: true });
    spies.fetch.mockResolvedValue({ ...room, canUpload: false });
    expect(await syncRoomDrafts(reopened, actor, room.actionId, new AbortController().signal)).toBe(
      0,
    );
    expect(spies.upload).not.toHaveBeenCalled();
    expect((await pendingRoomDrafts(reopened, actor, room.actionId))[0]).toMatchObject({
      id: uploadId,
      state: "blocked",
    });
    expect(await (await reopened.original(actor, uploadId))?.text()).toBe("original bytes");
  } finally {
    reopened.close();
  }
}, 30000);
