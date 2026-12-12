import { useEffect, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { resolveProjectSelection } from "@/lib/project-selection";

export function ProjectContextBoundary({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const { projectId, selectProject } = auth;
  const location = useRouterState({ select: (s) => s.location });
  const search = location.search as Record<string, unknown>;
  const match = location.pathname.match(/^\/app\/projects\/(?:map\/|geometry\/)?([^/]+)\/?$/);
  const requested =
    search.project === undefined
      ? undefined
      : typeof search.project === "string"
        ? search.project
        : "";
  let slug: string | undefined;
  try {
    if (match) slug = decodeURIComponent(match[1]);
  } catch {
    // Never open the previous project when a shared URL is malformed.
    slug = match?.[1];
  }
  const selection = resolveProjectSelection(
    auth.organizations,
    auth.orgId,
    auth.projectId,
    requested,
    slug,
  );
  useEffect(() => {
    if (!selection.invalid && selection.projectId && selection.projectId !== projectId)
      selectProject(selection.projectId);
  }, [selection.invalid, selection.projectId, projectId, selectProject]);
  if (selection.invalid)
    return (
      <div role="alert" className="p-6 space-y-3">
        <h2 className="font-semibold">Projektet er ikke tilgængeligt i den valgte kontekst</h2>
        <p>Vælg organisation og projekt igen. Der er ikke valgt et erstatningsprojekt.</p>
        <div className="flex flex-wrap gap-3">
          <Link to="/select" className="inline-flex min-h-11 items-center rounded-lg border px-4">
            Vælg projekt
          </Link>
          <Link
            to="/opgaver"
            className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-primary-foreground"
          >
            Gå til mine opgaver
          </Link>
        </div>
      </div>
    );
  if (selection.projectId !== projectId) return <p className="p-6">Indlæser projektvalg…</p>;
  return children;
}
