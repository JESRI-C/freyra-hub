import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowRight, ChevronDown, FileText } from "lucide-react";
import { Card, CardHeader } from "@/components/ui-bits";
import { ManagerDashboard } from "@/components/project/ManagerDashboard";
import { useAuth, type Organization } from "@/lib/auth";
import { canCreateProject } from "@/lib/project-create";

export const Route = createFileRoute("/app/overview")({
  head: () => ({ meta: [{ title: "I dag | GoFreyra" }] }),
  component: DashboardPage,
});

function DashboardPage() {
  const { currentOrg, user, loading, refreshing, authError } = useAuth();
  if (loading || refreshing)
    return (
      <p role="status" className="p-6">
        Kontrollerer adgang…
      </p>
    );
  if (authError)
    return (
      <p role="alert" className="p-6">
        Din adgang kunne ikke bekræftes.
      </p>
    );
  return (
    <main
      className="mx-auto w-full max-w-[1580px] min-w-0 space-y-5 px-3 py-5 sm:px-6 lg:py-7"
      key={user?.id + ":" + currentOrg?.id}
    >
      {user &&
        currentOrg &&
        (Array.isArray(currentOrg.projects) && currentOrg.projects.length === 0 ? (
          <NoVisibleProjects organization={currentOrg} />
        ) : (
          <>
            <ManagerDashboard actorId={user.id} organizationId={currentOrg.id} />
            <Portfolio actorId={user.id} organizationId={currentOrg.id} />
          </>
        ))}
      <LavbundTile />
    </main>
  );
}

function NoVisibleProjects({ organization }: { organization: Organization }) {
  const canCreate = canCreateProject(organization.role);
  return (
    <section aria-labelledby="dashboard-title" className="space-y-5">
      <h1 id="dashboard-title" className="text-3xl font-semibold">
        I dag
      </h1>
      <div className="space-y-3 rounded-2xl border bg-card p-5 [overflow-wrap:anywhere]">
        <h2 className="text-xl font-semibold">Ingen sager at vise i {organization.name}</h2>
        <p className="text-muted-foreground">
          {canCreate
            ? "Åbn sagsoversigten, og vælg »Opret sag« for at komme i gang."
            : "Bed en administrator om adgang, hvis du mangler en sag."}
        </p>
        <div className="flex flex-wrap gap-3">
          {canCreate && (
            <Link
              to="/app/projects"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 font-medium text-primary-foreground hover:opacity-90"
            >
              Åbn sagsoversigten
              <ArrowRight size={16} aria-hidden />
            </Link>
          )}
          <Link
            to="/opgaver"
            className="inline-flex min-h-11 items-center rounded-lg border px-4 font-medium text-primary hover:bg-secondary"
          >
            Mine opgaver
          </Link>
        </div>
      </div>
    </section>
  );
}

function Portfolio({ actorId, organizationId }: { actorId: string; organizationId: string }) {
  const [open, setOpen] = useState(false);
  // Expensive per-project queries only run when the user asks for indicators.
  const results = useQuery({
    queryKey: ["dashboard-portfolio", actorId, organizationId],
    enabled: open,
    retry: false,
    queryFn: async () => {
      const { getAllNatureProjectSummaries } = await import("@/services/projects-service");
      const rows = await getAllNatureProjectSummaries(organizationId);
      if (rows.some((row) => !row || row.project.organization_id !== organizationId))
        throw Error("Projektlisten har ændret sig.");
      return rows;
    },
  });
  return (
    <section className="rounded-2xl border bg-card px-5 shadow-soft">
      <h2>
        <button
          type="button"
          className="flex min-h-16 w-full items-center justify-between gap-2 text-left font-semibold focus-visible:outline-2 focus-visible:outline-primary"
          aria-expanded={open}
          aria-controls="project-figures"
          onClick={() => setOpen(!open)}
        >
          Nøgletal for organisationens naturprojekter{" "}
          <ChevronDown aria-hidden size={18} className={open ? "rotate-180" : ""} />
        </button>
      </h2>
      <div id="project-figures" hidden={!open} className="pb-5">
        {results.isError || results.isPaused ? (
          <p role="alert">
            Projektdata kunne ikke hentes.{" "}
            <button className="min-h-11 underline" onClick={() => void results.refetch()}>
              Hent igen
            </button>
          </p>
        ) : !results.data ? (
          <p role="status">Henter projektdata…</p>
        ) : !results.data.length ? (
          <p>Der er ingen naturprojekter at vise.</p>
        ) : (
          <ul className="divide-y">
            {results.data.map(({ project, indicators, activeDataSources }) => {
              const metric = (key: string, unit = "") => {
                const value = indicators.find((i) => i.key === key)?.value;
                return value == null ? "Ikke målt" : value.toLocaleString("da-DK") + unit;
              };
              return (
                <li
                  key={project.id}
                  className="grid items-center gap-3 border-t py-4 text-sm sm:grid-cols-2 xl:grid-cols-[1.4fr_2fr_auto] [overflow-wrap:anywhere]"
                >
                  <div>
                    <Link
                      to="/app/projects/$slug"
                      params={{ slug: project.slug || project.id }}
                      className="font-semibold hover:underline"
                    >
                      {project.name}
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {project.status || "Status ukendt"} ·{" "}
                      {project.geometry_area_ha == null
                        ? "Areal ukendt"
                        : Number(project.geometry_area_ha).toLocaleString("da-DK") + " ha"}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    {[
                      ["Rapportparathed", metric("report_readiness", " %")],
                      ["Datakvalitet", metric("data_quality", " %")],
                      ["Biodiversitet", metric("biodiversity_index")],
                      ["Aktive kilder", activeDataSources],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className="font-medium">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <Link
                    to="/app/projects/$slug"
                    params={{ slug: project.slug || project.id }}
                    search={{ tab: "rapporter" }}
                    className="inline-flex min-h-11 items-center gap-2 text-primary hover:underline"
                  >
                    <FileText size={16} aria-hidden />
                    Rapporter
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

function LavbundTile() {
  const { currentOrg, user } = useAuth();
  const organizationId = currentOrg?.id;
  const { data, error } = useQuery({
    queryKey: ["lavbund", "overblik", organizationId, user?.id],
    queryFn: async () => {
      const { getLavbundOverblik } = await import("@/services/lavbundService");
      return getLavbundOverblik(organizationId);
    },
    staleTime: 5 * 60 * 1000,
    enabled: Boolean(organizationId),
  });
  if (!organizationId) return null;
  if (error) {
    return (
      <Card>
        <CardHeader title="LavbundsMRV" subtitle="Datagrundlag kunne ikke hentes" />
        <div role="alert" className="px-5 pb-5 text-sm text-destructive">
          Lavbundsdata kunne ikke hentes. Kontrollér forbindelsen og modulets datagrundlag, før du
          bruger tallene.
        </div>
      </Card>
    );
  }
  if (!data || data.antalProjekter === 0) return null;
  return (
    <Card>
      <CardHeader
        title="LavbundsMRV"
        subtitle="Målt verifikation af CO₂-effekt (v12) på lavbundsprojekter"
        action={
          <Link
            to="/app/lavbund"
            className="text-xs inline-flex items-center gap-1 text-primary hover:underline"
          >
            Åbn modul <ArrowRight className="h-3 w-3" />
          </Link>
        }
      />
      <div className="px-5 pb-5 grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-xl border p-3">
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Projekter</div>
          <div className="text-lg font-semibold tabular-nums mt-0.5">{data.antalProjekter}</div>
        </div>
        <div className="rounded-xl border p-3">
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">
            Samlet areal
          </div>
          <div className="text-lg font-semibold tabular-nums mt-0.5">
            {data.samletArealHa.toLocaleString("da-DK")} ha
          </div>
        </div>
        <div className="rounded-xl border p-3">
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">
            Krediteret (v12)
          </div>
          <div className="text-lg font-semibold tabular-nums mt-0.5">
            {data.krediteretTotal.toLocaleString("da-DK")} t CO₂e/år
          </div>
        </div>
        <div className="rounded-xl border p-3">
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">
            Verificeret (bogført)
          </div>
          <div
            className={`text-lg font-semibold tabular-nums mt-0.5 ${data.verificeretTotal === null ? "text-muted-foreground" : "text-primary"}`}
          >
            {data.verificeretTotal !== null
              ? `${data.verificeretTotal.toLocaleString("da-DK")} t CO₂e/år`
              : "—"}
          </div>
        </div>
      </div>
    </Card>
  );
}
