import { createFileRoute, Link } from "@tanstack/react-router";
import { CustomerWorkspace } from "@/components/project/CustomerWorkspace";
import { useAuth } from "@/lib/auth";
import { readDashboardProject } from "@/lib/dashboard-return";
import {
  ManagerWorkOrders,
  type ManagerWorkOrderView,
} from "@/components/project/ManagerWorkOrders";

export const Route = createFileRoute("/app/work-orders")({
  ssr: false,
  head: () => ({ meta: [{ title: "Arbejdsordrer — Freyra" }] }),
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: ManagerWorkOrderView | "customers" } =>
    typeof search.view === "string" &&
    ["planning", "board", "list", "map", "customers"].includes(search.view)
      ? { view: search.view as ManagerWorkOrderView | "customers" }
      : {},
  component: WorkOrdersPage,
});

function WorkOrdersPage() {
  const { view } = Route.useSearch();
  const { currentOrg, currentProject, user } = useAuth();
  const selected = user && currentOrg ? readDashboardProject(user.id, currentOrg.id) : null;
  const photoProject = selected
    ? currentOrg?.projects.find((project) => project.id === selected)
    : currentProject;
  const navigate = Route.useNavigate();
  return (
    <main className="mx-auto w-full max-w-[1600px] space-y-5 px-3 py-5 sm:px-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {view === "customers"
            ? "Kunder og sager"
            : view === "planning"
              ? "Ugeplan"
              : view === "map"
                ? "Kort og fotos"
                : "Arbejdsordrer"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {view === "customers"
            ? "Saml kunden, kontaktpersonerne og grundlaget for jeres sager."
            : view === "map"
              ? "Find job på kortet, eller åbn en sags fotoatlas for at gennemgå billeder og kamerapositioner."
              : "Planlæg og følg op på tværs af dine projekter."}
        </p>
        <nav aria-label="Arbejdsområder" className="mt-3 flex flex-wrap gap-2 text-sm">
          {view === "map" && (
            <>
              {photoProject && (
                <Link
                  className="inline-flex min-h-11 max-w-full items-center rounded-xl bg-primary px-4 py-2 font-medium text-primary-foreground [overflow-wrap:anywhere]"
                  to="/app/projects/$slug"
                  params={{ slug: photoProject.id }}
                  search={{ tab: "medier" }}
                >
                  Fotoatlas · {photoProject.name}
                </Link>
              )}
              <Link
                className="inline-flex min-h-11 items-center rounded-xl border px-4"
                to="/app/projects"
                search={{ tool: "tab:medier" }}
              >
                {photoProject ? "Vælg en anden sag" : "Vælg sag til fotoatlas"}
              </Link>
            </>
          )}
          {view === "customers" && (
            <>
              <Link
                className="inline-flex min-h-11 items-center rounded-xl border px-4"
                to="/app/projects"
              >
                Naturprojekter
              </Link>
              <Link
                className="inline-flex min-h-11 items-center rounded-xl border px-4"
                to="/app/construction"
              >
                Byggeprojekter
              </Link>
            </>
          )}
          <Link
            className="inline-flex min-h-11 items-center rounded-xl border px-4"
            to="/app/work-orders"
            search={{ view: "planning" }}
          >
            Ugeplan
          </Link>
          <Link
            className="inline-flex min-h-11 items-center rounded-xl border px-4"
            to="/app/work-orders"
            search={{ view: "customers" }}
          >
            Kunder og sager
          </Link>
        </nav>
      </header>
      {view === "customers" ? (
        <CustomerWorkspace />
      ) : (
        <ManagerWorkOrders
          view={view}
          onViewChange={(nextView) => void navigate({ search: { view: nextView }, replace: true })}
        />
      )}
    </main>
  );
}
