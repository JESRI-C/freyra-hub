import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentalLayers } from "../EnvironmentalLayers";
import { environmentalRows } from "../environmental-rows";
import { fetchPlantingPolygonSource } from "@/services/baseline/planting-polygon-sources.server";
import { fetchWaterPlanNatureSource } from "@/services/baseline/water-plan-nature-source.server";
import { buildRasterQueryProjection } from "@/services/baseline/raster-query-projection";
import {
  WATER_PLAN_NATURE_CRS,
  WATER_PLAN_NATURE_PRODUCTS,
} from "@/services/baseline/water-plan-nature-source";
import { baselineSha256 } from "@/services/baseline/public-baseline-service";
import type {
  PublicBaselineSnapshot,
  PublicBaselineSource,
} from "@/services/baseline/public-baseline-types";

const polygon = {
  type: "Polygon" as const,
  coordinates: [
    [
      [9.49945, 55.69962],
      [9.50391, 55.69962],
      [9.50391, 55.70046],
      [9.49945, 55.70046],
      [9.49945, 55.69962],
    ],
  ],
};
const input = { polygon, dateFrom: "2026-12-01", dateTo: "2026-12-12" };
const at = "2026-12-12T10:00:00.000Z";
async function saved(...sources: PublicBaselineSource[]) {
  return {
    projectId: "north",
    manifest: {
      project: { id: "north", polygon, polygonSha256: await baselineSha256(polygon) },
      period: { from: input.dateFrom, to: input.dateTo },
      sources,
    },
  } as PublicBaselineSnapshot;
}
const loadLowland = () =>
  fetchPlantingPolygonSource("planting-lowland", input, {
    fetchImpl: vi.fn().mockResolvedValue(
      Response.json({
        type: "FeatureCollection",
        numberMatched: 1,
        numberReturned: 1,
        crs: { type: "name", properties: { name: "urn:ogc:def:crs:CRS::84" } },
        features: [{ type: "Feature", id: "north.lowland.1", geometry: polygon }],
      }),
    ),
  });
describe("K03 · Prøvepark Nord", () => {
  it("shows a verified zero for § 3 and protected streams, unknown Natura 2000, one lowland polygon", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () =>
      Response.json({
        type: "FeatureCollection",
        numberMatched: 0,
        totalFeatures: 0,
        numberReturned: 0,
        crs: { type: "name", properties: { name: WATER_PLAN_NATURE_CRS } },
        timeStamp: at,
        features: [],
      }),
    );
    const nature = await fetchWaterPlanNatureSource(
      { ...input, geometrySha256: await baselineSha256(polygon) },
      { fetchImpl, now: () => at },
    );
    const low = await loadLowland();
    expect(nature.error).toBeNull();
    expect(low.error).toBeNull();
    const snapshot = await saved(nature, low);
    expect(environmentalRows(snapshot).map((r) => r.n)).toEqual([0, 0, null, 1]);
    const html = renderToStaticMarkup(
      <EnvironmentalLayers projectId="north" snapshot={snapshot} />,
    );
    for (const s of [
      "2026-12-12",
      "Kulstof 2022",
      "Natura 2000",
      "Antal ukendt",
      "Geografisk dækning",
      "0 registreringer",
      "1 kortpolygon",
    ])
      expect(html).toContain(s);
    expect(
      renderToStaticMarkup(<EnvironmentalLayers projectId="south" snapshot={snapshot} />),
    ).not.toContain("0 registreringer");
  });
  it("uses the two separate registry products with positive counts at N2", async () => {
    const [x, y] = buildRasterQueryProjection(polygon).bbox;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (resource) => {
      const layer = new URL(String(resource)).searchParams.get("typeNames");
      const i = WATER_PLAN_NATURE_PRODUCTS.findIndex((p) => p.layer === layer);
      const product = WATER_PLAN_NATURE_PRODUCTS[i];
      const count =
        product.id === "protected-nature" ? 1 : product.id === "protected-watercourses" ? 2 : 0;
      const features = Array.from({ length: count }, (_, index) => {
        const id = (n: number) => n + "0000000-0000-4000-8000-00000000000" + (index + 1);
        const area = product.id === "protected-nature";
        const a = x + 50 + index * 15,
          b = y + 50;
        return {
          type: "Feature",
          id: (area ? "bes_naturtyper." : "bes_vandloeb.") + id(i + 5),
          geometry_name: product.geometryName,
          geometry: area
            ? {
                type: "MultiPolygon",
                coordinates: [
                  [
                    [
                      [a, b],
                      [a + 5, b],
                      [a + 5, b + 5],
                      [a, b + 5],
                      [a, b],
                    ],
                  ],
                ],
              }
            : {
                type: "MultiLineString",
                coordinates: [
                  [
                    [a, b],
                    [a + 5, b + 5],
                  ],
                ],
              },
          properties: {
            Temakode: product.themeCode,
            Temanavn: product.title,
            Objekt_id: id(i + 1),
            Version_id: id(i + 5),
            Systid_fra: at,
            Systid_til: null,
            Oprettet: at,
            Statuskode: 3,
            Status: "Gældende / Vedtaget",
            ...(area
              ? {
                  Natyp_kode: 1,
                  Natyp_navn: "Eng",
                  Besig_dato: null,
                  Vedligehold_status: null,
                  Vedligehold_tid: null,
                }
              : {}),
          },
        };
      });
      return Response.json({
        type: "FeatureCollection",
        numberMatched: count,
        totalFeatures: count,
        numberReturned: count,
        features,
        timeStamp: at,
        crs: { type: "name", properties: { name: WATER_PLAN_NATURE_CRS } },
      });
    });
    const nature = await fetchWaterPlanNatureSource(
      { ...input, geometrySha256: await baselineSha256(polygon) },
      { fetchImpl, now: () => at },
    );
    expect(nature.error).toBeNull();
    const snapshot = await saved(nature);
    expect(environmentalRows(snapshot).map((r) => r.n)).toEqual([1, 2, null, null]);
    const html = renderToStaticMarkup(
      <EnvironmentalLayers projectId="north" snapshot={snapshot} />,
    );
    for (const text of [
      nature.provider,
      nature.dataset,
      "1 registrering",
      "2 registreringer",
      "2026-12-01",
      "2026-12-12",
      "Overlap med projektet er uafklaret.",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("1 registreringer");
    expect(environmentalRows(await saved({ ...nature, status: "timeout" }))[0].n).toBeNull();
  });
  it("rejects malformed, outdated and incomplete lowland polygons", async () => {
    const source = await loadLowland();
    const get = async (s: PublicBaselineSource) => environmentalRows(await saved(s))[3].n;
    for (const patch of [
      { fetchedAt: "?" },
      { payloadSha256: "incomplete" },
      { datasetVersion: "2020" },
      { adapterVersion: "old" },
      { provider: "" },
    ])
      expect(await get({ ...source, ...patch })).toBeNull();
    for (const patch of [
      { featureIds: [] },
      { numberReturned: 0 },
      { numberMatched: 2 },
      { crs: "EPSG:25832" },
      {
        geometries: [
          {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [1, 1],
                [0, 1],
                [1, 0],
                [0, 0],
              ],
            ],
          },
        ],
      },
    ]) {
      const payload: unknown = { ...(source.payload as object), ...patch };
      expect(
        await get({ ...source, payload: payload as PublicBaselineSource["payload"] }),
      ).toBeNull();
    }
  });
  it("keeps unavailable, partial, denied, duplicate, preview and wrong-scope data distinct", async () => {
    const low = await loadLowland();
    const result = async (...s: PublicBaselineSource[]) =>
      environmentalRows(await saved(...s))[3].n;
    expect(await result()).toBeNull();
    expect(await result(low, low)).toBeNull();
    expect(await result({ ...low, mode: "preview" })).toBeNull();
    expect(
      await result({ ...low, coverage: { ...low.coverage, paginationComplete: false } }),
    ).toBeNull();
    expect(await result({ ...low, query: { ...low.query, geometrySha256: "wrong" } })).toBeNull();
    expect(
      await result({ ...low, query: { ...low.query, requestedFrom: "2026-11-30" } }),
    ).toBeNull();
    const blocked = await saved({
      ...low,
      status: "failed",
      error: { code: "42501", message: "test" },
    });
    const html = renderToStaticMarkup(<EnvironmentalLayers projectId="north" snapshot={blocked} />);
    expect(html).toContain("Ingen adgang");
    expect(html).not.toContain("1 kortpolygon");
  });
});
