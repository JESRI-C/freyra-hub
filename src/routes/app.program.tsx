import { createFileRoute } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { ProgramMap } from "@/components/ProgramMap";
import { canViewDevelopment } from "@/lib/development-access";
export const Route = createFileRoute("/app/program")({
  head: () => ({ meta: [{ title: "Funktionsoversigt | GoFreyra" }] }),
  validateSearch: (search: Record<string, unknown>): { visning?: "skyhost" } =>
    search.visning === "skyhost" ? { visning: "skyhost" } : {},
  component: Page,
});
function Page() {
  const { currentProject, currentOrg, user } = useAuth();
  const { visning } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProgramMap
      key={JSON.stringify([user?.id, currentOrg?.id, currentProject?.id])}
      projectId={currentProject?.id}
      projectName={currentProject?.name}
      showDevelopment={canViewDevelopment(currentOrg?.role)}
      mode={visning ?? "program"}
      onModeChange={(mode) =>
        void navigate({ search: mode === "skyhost" ? { visning: "skyhost" } : {} })
      }
    />
  );
}
