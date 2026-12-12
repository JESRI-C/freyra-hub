import { it, expect, vi } from "vitest";
import { MOCK_PROJEKTER, MOCK_MAALEPUNKTER } from "@/data/lavbundMockData";
import { bygSnapshot } from "../lavbundBeregning";
import { lowlandTrace } from "../lavbund-report-trace";
import { ledgerAppend, verifyLedgerRows } from "../ledgerService";
vi.mock("../lavbundService", () => ({}));
const project = { ...MOCK_PROJEKTER[0], etableringsdato: "2026-04-01" };
const points = MOCK_MAALEPUNKTER.filter((p) => p.projektId === project.id);
const data = ["2025-03-15", "2026-06-15"].map((date) => ({
  maalepunktId: points[0].id,
  dybdeM: 0.04,
  tidspunkt: date + "T09:00:00Z",
  kilde: "manuel_pejling" as const,
}));
const snapshot = bygSnapshot({
  projekt: project,
  readings: data,
  transekterFoer: [],
  transekterEfter: [],
  groefter: [],
});
it("links a calculated estimate to unit, observed period, station, factors and the matching audit chain", async () => {
  const entry = await ledgerAppend("test", "trace", {
    actor: "tester",
    event: "case",
    detail: "synthetic",
  });
  const verified = await verifyLedgerRows([entry]);
  const trace = lowlandTrace(project, data, points, snapshot, [entry], verified.ok);
  expect(trace).toMatchObject({
    basis: "calculated",
    issuedCredits: null,
    estimate: snapshot.co2.verificeretTotal,
    unit: "t CO₂e/år",
    source: {
      points: [points[0].id],
      period: { baseline: { antal: 1 }, efter: { antal: 1 } },
      readingUnit: "m",
      factorVersion: snapshot.faktorVersioner.co2,
    },
    ledger: { lastHash: entry.hash, status: "checked" },
    missing: [],
  });
  for (const change of [{ detail: "changed" }, { hash: "" }, { seq: 2 }]) {
    const row = { ...entry, ...change };
    const check = await verifyLedgerRows([row]);
    expect(check.ok).toBe(false);
    expect(lowlandTrace(project, data, points, snapshot, [row], check.ok).ledger.status).toBe(
      "broken",
    );
  }
});
it("never describes an empty chain as checked", () => {
  expect(lowlandTrace(project, data, points, snapshot, [], true).ledger.status).toBe("missing");
});
it("keeps unavailable estimates distinct from zero and rejects a different project", () => {
  for (const bad of [
    lowlandTrace(project, [], points, snapshot, [], false),
    lowlandTrace({ ...project, etableringsdato: undefined }, data, points, snapshot, [], true),
    lowlandTrace({ ...project, samletArealHa: 111 }, data, points, snapshot, [], true),
    lowlandTrace(project, data, [], snapshot, [], true),
    lowlandTrace(project, [data[0]], points, snapshot, [], true),
    lowlandTrace(
      project,
      data,
      points,
      { ...snapshot, co2: { ...snapshot.co2, verificeretTotal: -10 } },
      [],
      true,
    ),
  ]) {
    expect(bad.estimate).toBeNull();
    expect(bad.missing.length).toBeGreaterThan(0);
  }
  expect(() =>
    lowlandTrace(project, data, points, { ...snapshot, projektId: "other" }, [], true),
  ).toThrow(/projekt/);
});
