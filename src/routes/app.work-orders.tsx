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
  const mapProject = selected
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
              ? "Find job på tværs af sager. Vælg en sag for at se projektkortet eller gennemgå billeder i fotoatlasset."
              : "Planlæg og følg op på tværs af dine projekter."}
        </p>
        <nav aria-label="Arbejdsområder" className="mt-3 flex flex-wrap gap-2 text-sm">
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
          initialMapProjectId={view === "map" ? mapProject?.id : undefined}
          onViewChange={(nextView) => void navigate({ search: { view: nextView }, replace: true })}
        />
      )}
    </main>
  );
}
