import { expect, it } from "vitest";
import { atlasSelection } from "../atlas-navigation";

const rows = Array.from({ length: 121 }, (_, i) => ({
  id: "F" + i,
  lat: i % 5 ? 55 : null,
  lon: 9,
}));

it("follows the filtered photo sequence and expands to the selected page", () => {
  expect(atlasSelection([rows[101], rows[3], rows[29]], "F3")).toMatchObject({
    previous: "F101",
    next: "F29",
    index: 1,
    count: 3,
  });
  for (const index of [0, 23, 24, 47, 48, 110, 120]) {
    const cursor = atlasSelection(rows, "F" + index);
    expect(cursor.visibleLimit).toBe(24 * (1 + Math.floor(index / 24)));
    expect(cursor.previous).toBe(rows[index - 1]?.id);
    expect(cursor.next).toBe(rows[index + 1]?.id);
  }
});

it("accounts for missing coordinates without excluding zero or picking another photo", () => {
  expect(atlasSelection(rows, "gone")).toMatchObject({
    index: -1,
    next: undefined,
    located: 96,
    count: 121,
  });
  expect(
    atlasSelection(
      [
        { id: "a", lat: 0, lon: 0 },
        { id: "b", lat: 0 },
      ],
      null,
    ).missing.map((p) => p.id),
  ).toEqual(["b"]);
  expect(atlasSelection([], null)).toMatchObject({
    index: -1,
    located: 0,
    count: 0,
    previous: undefined,
    next: undefined,
  });
});
