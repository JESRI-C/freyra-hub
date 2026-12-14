import type {
  PublicBaselineSource,
  PublicBaselineSnapshot,
} from "@/services/baseline/public-baseline-types";
import { parseSavedWaterPlanNatureSource } from "@/services/baseline/water-plan-nature-saved-payload";
import {
  hasUsablePolygonTopology,
  POLYGON_TOPOLOGY_METHOD,
} from "@/services/baseline/polygon-topology";
import { z } from "zod";

const ring = z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(4);
const area = z.array(ring).min(1);
const polygonInventory = z.object({
  schema: z.literal("freyra.planting-polygons/v1"),
  layer: z.literal("natur:kulstof2022"),
  crs: z.literal("EPSG:4326"),
  featureIds: z.array(z.string().min(1)),
  geometries: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("Polygon"), coordinates: area }),
      z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(area).min(1) }),
    ]),
  ),
  numberMatched: z.number().int().nonnegative(),
  numberReturned: z.number().int().nonnegative(),
  geometryValidation: z.object({
    method: z.literal(POLYGON_TOPOLOGY_METHOD),
    rejectionReason: z.null(),
    receivedFeatureCount: z.number().int().nonnegative(),
    rejectedFeatureCount: z.literal(0),
  }),
});
export function lowlandCount(source?: PublicBaselineSource) {
  if (
    !source ||
    source.id !== "planting-lowland" ||
    source.coverage.spatial !== "complete" ||
    source.adapterVersion !== "planting-polygons-topology/v3" ||
    source.datasetVersion !== "Kulstof2022"
  )
    return null;
  const parsed = polygonInventory.safeParse(source.payload);
  if (!parsed.success) return null;
  const p = parsed.data;
  const n = source.coverage.returnedCount;
  if (
    n === null ||
    p.numberMatched !== n ||
    p.numberReturned !== n ||
    p.geometries.length !== n ||
    p.geometryValidation.receivedFeatureCount !== n ||
    p.featureIds.length !== n ||
    new Set(p.featureIds).size !== n ||
    !p.geometries.every(hasUsablePolygonTopology)
  )
    return null;
  return n;
}
export function environmentalRows(snapshot: PublicBaselineSnapshot) {
  const { manifest } = snapshot;
  function find(id: string) {
    const all = manifest.sources.filter((s) => s.id === id);
    if (all.length !== 1) return;
    const s = all[0];
    if (
      s.query.geometrySha256 !== manifest.project.polygonSha256 ||
      s.query.requestedFrom !== manifest.period.from ||
      s.query.requestedTo !== manifest.period.to
    )
      return;
    return s;
  }
  function usable(s?: PublicBaselineSource): s is PublicBaselineSource {
    return (
      !!s &&
      (s.mode === "live" || s.mode === "import") &&
      ["complete", "partial"].includes(s.status) &&
      !s.error &&
      s.coverage.paginationComplete &&
      !!s.provider.trim() &&
      !!s.dataset.trim() &&
      !!s.payloadSha256 &&
      /^[0-9a-f]{64}$/.test(s.payloadSha256) &&
      Number.isFinite(Date.parse(s.fetchedAt))
    );
  }
  const nature = find("water-plan-nature"),
    lowland = find("planting-lowland");
  const data = usable(nature) ? parseSavedWaterPlanNatureSource(nature) : null;
  const numberFor = (id: "protected-nature" | "protected-watercourses") =>
    data?.products.find((p) => p.id === id)?.candidates.length ?? null;
  return [
    {
      label: "§ 3-natur",
      unit: "registreringer",
      source: nature,
      n: numberFor("protected-nature"),
      note: "Mulige fund i søgeområdet. Overlap med projektet er uafklaret.",
    },
    {
      label: "Beskyttede vandløb",
      unit: "registreringer",
      source: nature,
      n: numberFor("protected-watercourses"),
      note: "Tilknytning til den valgte delstrækning kræver en faglig vurdering.",
    },
    {
      label: "Natura 2000",
      unit: "områder",
      source: undefined,
      n: null,
      note: "Ingen særskilt Natura 2000-kilde i denne dataversion.",
    },
    {
      label: "Lavbund",
      unit: "kortpolygoner",
      source: lowland,
      n: usable(lowland) ? lowlandCount(lowland) : null,
      note: "Kulstof 2022 beskriver kortlagte jorder. Lokal jordbund og klimaeffekt er uafklaret.",
    },
  ];
}
