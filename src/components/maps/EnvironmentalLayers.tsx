import type { PublicBaselineSnapshot } from "@/services/baseline/public-baseline-types";
import { environmentalRows } from "./environmental-rows";
const coverage = { complete: "fuld", partial: "delvis", none: "ingen", unknown: "ukendt" };
export function EnvironmentalLayers({
  snapshot,
  projectId,
}: {
  snapshot: PublicBaselineSnapshot;
  projectId: string;
}) {
  if (snapshot.projectId !== projectId || snapshot.manifest.project.id !== projectId)
    return <p role="alert">Kortlagene tilhører en anden sag.</p>;
  return (
    <section aria-label="Miljølag" className="space-y-2">
      <h3 className="font-semibold">Miljølag i den gemte version</h3>
      <p className="text-sm">
        Søgeperiode {snapshot.manifest.period.from} til {snapshot.manifest.period.to}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {environmentalRows(snapshot).map(({ label, n, unit, source: s, note }) => (
          <article
            key={label}
            className="min-w-0 space-y-1 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]"
          >
            <h4 className="font-semibold">{label}</h4>
            <p>
              {s?.error && ["403", "42501", "FORBIDDEN", "ACCESS_DENIED"].includes(s.error.code)
                ? "Ingen adgang"
                : n == null
                  ? "Antal ukendt"
                  : "Modtaget · " +
                    n +
                    " " +
                    (n === 1
                      ? unit === "kortpolygoner"
                        ? "kortpolygon"
                        : unit === "områder"
                          ? "område"
                          : "registrering"
                      : unit)}
            </p>
            <p className="text-xs">
              {s
                ? [
                    s.provider,
                    s.dataset,
                    "Hentet " +
                      (Number.isFinite(Date.parse(s.fetchedAt))
                        ? s.fetchedAt.slice(0, 10)
                        : "på ukendt dato"),
                  ].join(" · ")
                : "Kilde og dato mangler"}
            </p>
            <p className="text-xs">
              Geografisk dækning {s ? coverage[s.coverage.spatial] : "ukendt"} · Tidsdækning{" "}
              {s ? coverage[s.coverage.temporal] : "ukendt"}
            </p>
            <p className="text-xs text-muted-foreground">{note}</p>
          </article>
        ))}
      </div>
      <p className="text-xs">
        Antallet gælder den hentede søgning. Nul registreringer kan ikke udelukke beskyttelse.
      </p>
    </section>
  );
}
