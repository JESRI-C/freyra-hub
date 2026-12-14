import type {
  BeregningsSnapshot,
  LavbundsProjekt,
  LedgerPost,
  Maalepunkt,
  VandstandsReading,
} from "@/types/lavbund";
import { beregnKrediteretCO2, beregnMetodeStat, beregnVerifikationsgrad } from "./lavbundBeregning";

export function lowlandTrace(
  project: LavbundsProjekt,
  readings: VandstandsReading[],
  points: Maalepunkt[],
  snapshot: BeregningsSnapshot,
  ledger: LedgerPost[],
  chainOk: boolean,
) {
  const ids = new Set(points.filter((point) => point.projektId === project.id).map((p) => p.id));
  const missing: string[] = [];
  const baseline = beregnKrediteretCO2(project);
  const calculated = beregnVerifikationsgrad(readings, project.etableringsdato);
  const period = beregnMetodeStat(readings, project.etableringsdato);
  if (project.id !== snapshot.projektId)
    throw new Error("Beregning og projekt stemmer ikke overens.");
  if (!project.etableringsdato || !Number.isFinite(Date.parse(project.etableringsdato)))
    missing.push("Etableringsdato mangler.");
  if (
    !baseline.ok ||
    !(project.samletArealHa > 0) ||
    project.arealFordeling.some((row) => !Number.isFinite(row.hektar) || row.hektar < 0)
  )
    missing.push("Kontrollér arealfordelingen.");
  if (readings.some((r) => !ids.has(r.maalepunktId)))
    missing.push("En måling kan ikke knyttes til projektets målepunkter.");
  if (readings.some((r) => !Number.isFinite(r.dybdeM) || !Number.isFinite(Date.parse(r.tidspunkt))))
    missing.push("Ugyldig vandstand eller måledato.");
  if (!calculated.antalMaalinger) missing.push("Målinger efter etablering mangler.");
  if (!snapshot.faktorVersioner.co2) missing.push("Faktorversion mangler.");
  const expected = baseline.krediteretTotal * calculated.verifikationsgrad;
  if (
    !Number.isFinite(expected) ||
    !Number.isFinite(snapshot.co2.verificeretTotal) ||
    Math.abs(expected - snapshot.co2.verificeretTotal) > 1e-6
  )
    missing.push("Beregningsgrundlag ændret.");
  const complete = missing.length === 0;
  return {
    schema: "freyra.lowland.indicator/v1",
    projectId: project.id,
    unit: "t CO₂e/år",
    basis: "calculated",
    issuedCredits: null,
    estimate: complete ? snapshot.co2.verificeretTotal : null,
    source: {
      areaHa: project.samletArealHa,
      distribution: project.arealFordeling,
      peatFraction: project.torvAndel ?? 1,
      establishment: project.etableringsdato ?? null,
      period,
      factorVersion: snapshot.faktorVersioner.co2,
      readingUnit: "m",
      points: [...new Set(readings.map((r) => r.maalepunktId))].sort(),
      formula:
        "Areal × emissionsfaktor × bufferandel × tørveandel, summeret og ganget med vægtet andel af målingerne",
    },
    missing,
    ledger: {
      status: !ledger.length ? "missing" : chainOk ? "checked" : "broken",
      count: ledger.length,
      lastHash: ledger.at(-1)?.hash ?? null,
    },
  };
}
