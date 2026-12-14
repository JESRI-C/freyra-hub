import { createFileRoute, Link } from "@tanstack/react-router";
import { CustomerWorkspace } from "@/components/project/CustomerWorkspace";
import { useAuth } from "@/lib/auth";
import {
  ManagerWorkOrders,
  type ManagerWorkOrderView,
} from "@/components/project/ManagerWorkOrders";

type WorkOrderSearch = {
  view?: ManagerWorkOrderView | "customers";
  project?: string;
  scope?: "all";
};

export const Route = createFileRoute("/app/work-orders")({
  ssr: false,
  head: () => ({ meta: [{ title: "Arbejdsordrer — Freyra" }] }),
  validateSearch: (search: Record<string, unknown>): WorkOrderSearch => {
    if (search.view === "map") {
      if (search.project !== undefined)
        return { view: "map", project: typeof search.project === "string" ? search.project : "" };
      return search.scope === "all" ? { view: "map", scope: "all" } : { view: "map" };
    }
    return typeof search.view === "string" &&
      ["planning", "board", "list", "customers"].includes(search.view)
      ? { view: search.view as WorkOrderSearch["view"] }
      : {};
  },
  component: WorkOrdersPage,
});

function WorkOrdersPage() {
  const { view, scope } = Route.useSearch();
  // ProjectContextBoundary resolves explicit links before mounting this page.
  const { currentProject } = useAuth();
  const mapProjectId = scope === "all" ? null : (currentProject?.id ?? null);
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
          initialMapProjectId={view === "map" ? mapProjectId : undefined}
          onViewChange={(nextView, project) =>
            void navigate({
              search:
                nextView === "map"
                  ? project
                    ? { view: "map", project }
                    : { view: "map", scope: "all" }
                  : { view: nextView },
              replace: true,
            })
          }
        />
      )}
    </main>
  );
}
