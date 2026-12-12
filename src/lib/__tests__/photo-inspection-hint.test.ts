import { describe, expect, it, vi } from "vitest";
import { photoHintFor, readPhotoHint } from "../photo-inspection-hint";

const source = {
  jobId: "A",
  version: 2,
  sha256: "ad819498ae36254881f4b9b979fc56db1aa4a8bf3e0f45b101c4a9928104bdb3",
};
const sample = {
  schema: "freyra.photo.v1",
  job_id: "A",
  revision: 2,
  photo_sha256: source.sha256,
  model_version: "demo-1",
  suggestion: "review",
  score: 0.997827,
  status: "experimental",
};
describe("Billedkontrol af en gemt afleveringsversion", () => {
  it.each([
    ["review", 0.997827],
    ["review", 0.5],
    ["no_signal", 0.499999],
    ["no_signal", 0],
    ["unavailable", null],
  ])("fortolker %s med værdien %s", (suggestion, score) => {
    expect(photoHintFor(source, { ...sample, suggestion, score })).toBe(suggestion);
  });
  it.each([{ job_id: "B" }, { revision: 1 }, { revision: 3 }, { photo_sha256: "b".repeat(64) }])(
    "afviser forkert binding %j",
    (change) => {
      expect(photoHintFor(source, { ...sample, ...change })).toBe("mismatch");
    },
  );
  it.each([
    { score: -0.5 },
    { score: 1.01 },
    { score: null },
    { score: 0.02 },
    { score: "1" },
    { score: true },
    { score: NaN },
    { suggestion: "unavailable" },
    { suggestion: "approved" },
    { job_id: "" },
    { revision: 2.5 },
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { photo_sha256: source.sha256.toUpperCase() },
    { model_version: "demo-2" },
    { schema: "freyra.photo.v2" },
    { status: "approved" },
    { extra: "data" },
  ])("viser aldrig et forslag ved ugyldigt svar %j", (change) => {
    expect(photoHintFor(source, { ...sample, ...change })).toBe("invalid");
  });
  it("afviser tomme, store, ulæselige og ugyldige filer", async () => {
    const text = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce("{");
    const read = (size: number) => readPhotoHint(source, { size, text } as unknown as File);
    for (const n of [0, 4097, 12, 1]) expect(await read(n)).toBe("invalid");
    expect(text).toHaveBeenCalledTimes(2);
  });
});
