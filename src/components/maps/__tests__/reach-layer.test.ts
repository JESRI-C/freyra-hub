import { expect, it, vi } from "vitest";
import { deniedLayer, readReachLayer } from "../reach-layer";
it("does not start a request after leaving", async () => {
  const controller = new AbortController();
  controller.abort();
  const load = vi.fn(async () => []);
  await expect(readReachLayer(controller.signal, load)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(load).not.toHaveBeenCalled();
});
it("drops a delayed original after the reader leaves, even when transport ignores abort", async () => {
  const controller = new AbortController();
  const result = readReachLayer(controller.signal, async () => [{ id: "N2", title: "p1" }]);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
});
it("preserves zero, order and the original rows", async () => {
  const signal = new AbortController().signal;
  const rows = [
    { id: "N2", station: 0 },
    { id: "N1", station: 150 },
  ];
  expect(await readReachLayer(signal, async () => rows)).toBe(rows);
  expect(await readReachLayer(signal, async () => [])).toEqual([]);
});
it.each([null, undefined, {}, 0, ""])("does not turn a missing layer into zero %#", async (raw) => {
  await expect(
    readReachLayer(new AbortController().signal, async () => raw as unknown as never[]),
  ).rejects.toThrow("Kortlaget mangler");
});
it.each([
  { code: "42501" },
  { code: "401" },
  { status: 403 },
  { code: 401 },
  { code: "x", status: "403" },
])("recognizes denied access %#", async (raw) => {
  await expect(
    readReachLayer(new AbortController().signal, async () => {
      throw raw;
    }),
  ).rejects.toBe(raw);
  expect(deniedLayer(raw)).toBe(true);
});
it.each([null, Error("403"), { code: "OFFLINE" }, { status: 500 }])(
  "does not infer access from network errors or text %#",
  (raw) => {
    expect(deniedLayer(raw)).toBe(false);
  },
);
