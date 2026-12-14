import type { ProjectScope } from "@/services/project-workspace-service";
import { latestEntries, type WorkspaceEntry } from "@/lib/project-workspace";
import type { ImpactUnit } from "@/lib/supabase/types";

// Internal portfolio only. Do not copy contact or financing fields to public_page.
export function PortfolioEvidence({
  scope,
  entries,
  units,
}: {
  scope: ProjectScope;
  entries: WorkspaceEntry[];
  units: ImpactUnit[];
}) {
  const rows = latestEntries(
    entries.filter(
      (row) => row.organization_id === scope.organizationId && row.project_id === scope.projectId,
    ),
  );
  const partners = rows.filter((row) => row.kind === "partner");
  const funding = rows.filter((row) => row.kind === "funding");
  const projectUnits = units.filter((unit) => unit.project_id === scope.projectId);
  const dated = projectUnits.filter(
    (u) =>
      u.verification_status === "verified" &&
      u.status === "issued" &&
      u.issued_at &&
      Number.isFinite(Date.parse(u.issued_at)) &&
      !!u.unit_type &&
      u.quantity !== null &&
      Number.isFinite(u.quantity) &&
      u.quantity > 0,
  );
  const outstanding = projectUnits.filter((u) => !dated.includes(u));
  return (
    <div className="space-y-4 text-sm break-words">
      <h3 className="font-semibold">Partnere på den valgte sag</h3>
      {partners.length === 0 && <p>Ingen partnere registreret.</p>}
      {partners.map((p) => (
        <p key={p.id}>
          {p.title} · {p.payload.role || "Rolle mangler"} ·{" "}
          {p.payload.source || "Aftalegrundlag mangler"} · v{p.version}
        </p>
      ))}
      <h3 className="font-semibold">Finansiering</h3>
      {funding.length === 0 && <p>Ingen finansiering registreret.</p>}
      {funding.map((f) => {
        const amount = f.payload.amount?.trim();
        const valid = amount && /^\d+(\.\d+)?$/.test(amount) && Number.isFinite(Number(amount));
        return (
          <p key={f.id}>
            {f.payload.organization || f.title} ·{" "}
            {valid ? amount.replace(".", ",") + " DKK" : "Beløb mangler"} ·{" "}
            {f.payload.status || "Status mangler"} · {f.payload.source || "Dokumentation mangler"} ·
            v{f.version}
          </p>
        );
      })}
      <h3 className="font-semibold">Effektenheder</h3>
      <p>Finansiering og beregnede effekter dokumenterer ingen udstedelse af kreditter.</p>
      {dated.map((u) => (
        <p key={u.id}>
          Registreret som udstedt og verificeret · {u.unit_type} · {u.quantity} ·{" "}
          {u.issued_at?.slice(0, 10)}
        </p>
      ))}
      {outstanding.length > 0 && (
        <h4 className="font-medium">Uafklaret udstedelse eller verifikation</h4>
      )}
      {outstanding.map((u) => (
        <p key={u.id}>
          {u.unit_type || "Enhed mangler"} · {u.quantity ?? "Mængde mangler"} ·{" "}
          {u.status || "Status mangler"} · {u.verification_status || "Verifikation mangler"}
        </p>
      ))}
      {projectUnits.length === 0 && <p>Ingen effektenheder registreret.</p>}
    </div>
  );
}
