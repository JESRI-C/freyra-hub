import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { workspaceStart } from "@/lib/workspace-start";

export const Route = createFileRoute("/")({
  component: Index,
});

function Index() {
  const { user, currentOrg, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" />;
  return <Navigate to={workspaceStart(currentOrg)} replace />;
}
