import { expect, it, vi } from "vitest";
import { fetchSeriesPhotos, type PhotoRoom } from "../work-order-photo-room";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => ({ createActorBoundSupabaseClient: () => ({ rpc }) }));
const key = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const context: PhotoRoom = {
  actionId: key(1),
  projectId: key(2),
  organizationId: key(3),
  title: "Fence",
  projectName: "Stream",
  planId: null,
  canUpload: false,
  scopedContributor: true,
};
function job(n: number) {
  return {
    action_id: key(n),
    project_id: context.projectId,
    title: "Job " + n,
    phase: n === 1 ? "before" : "during",
    checkpoint: "Fence",
    submission_id: null,
    submission_version: null,
  };
}
function photo(n: number, day: string | null, registered: string) {
  return {
    id: key(n),
    title: "Photo " + n,
    note: null,
    captured_at: day,
    registered_at: registered,
    position: null,
    observed_position: null,
    position_note: null,
    contributor_id: key(9),
    contributor_name: "Test",
    contributor_role: "municipality",
    storage_path: context.projectId + "/field-uploads/" + key(n) + "/original",
    sha256: "a".repeat(64),
  };
}
it("merges visible jobs chronologically by camera time with a registration-time fallback", async () => {
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ({
    data:
      name === "list_work_order_photo_series"
        ? [job(1), job(4)]
        : args.p_action_id === key(1)
          ? [photo(5, null, "2026-12-02T10:00:00Z")]
          : [photo(6, "2026-12-01T10:00:00Z", "2026-12-03T10:00:00Z")],
    error: null,
  }));
  const result = await fetchSeriesPhotos(key(9), context, false);
  expect(result.entries.map((x) => [x.id, x.job?.action_id])).toEqual([
    [key(6), key(4)],
    [key(5), key(1)],
  ]);
  expect(
    rpc.mock.calls
      .filter(([name]) => name === "list_work_order_photo_entries")
      .map(([, args]) => args.p_action_id),
  ).toEqual([key(1), key(4)]);
});
it("fails before fetching photos if any returned job belongs to another case", async () => {
  rpc
    .mockReset()
    .mockResolvedValue({ data: [job(1), { ...job(4), project_id: key(90) }], error: null });
  await expect(fetchSeriesPhotos(key(9), context, true)).rejects.toThrow("sagsreference");
  expect(rpc).toHaveBeenCalledTimes(1);
});
