import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Map, Search } from "lucide-react";
import {
  PROGRAM_AREAS,
  PROGRAM_FEATURES,
  programFeatureLink,
  programFeatureMatches,
  projectMapShortcut,
  type ProgramFeature,
  SKYHOST_JOB_AREAS,
} from "@/lib/program-map";
import { ProjectManagementLinks } from "./ProjectManagementLinks";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const control = `min-h-11 w-full min-w-0 rounded-lg border bg-card px-3 py-2 text-base ${focus}`;
const button = `inline-flex min-h-11 max-w-full items-center justify-center rounded-lg border bg-card px-4 py-2 text-sm font-medium hover:border-primary aria-pressed:border-primary aria-pressed:bg-secondary ${focus}`;
const statusLabels = {
  existing: "Eksisterende visning",
  partial: "Under udbygning",
  unlinked: "Afventer samling",
  planned: "Planlagt funktion",
};
export function ProgramMap({
  projectId,
  projectName,
  showDevelopment = false,
  mode: selectedMode,
  onModeChange,
}: {
  projectId?: string;
  projectName?: string;
  showDevelopment?: boolean;
  mode?: "program" | "skyhost";
  onModeChange?: (mode: "program" | "skyhost") => void;
}) {
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("all");
  const [status, setStatus] = useState("built");
  const [localMode, setMode] = useState<"program" | "skyhost">("program");
  const mode = selectedMode ?? localMode;
  const term = query.trim().toLocaleLowerCase("da-DK");
  function reset() {
    setQuery("");
    setArea("all");
    setStatus("built");
  }
  const visible = PROGRAM_FEATURES.filter(
    (item) =>
      (showDevelopment || item.id !== "/app/development") &&
      (area === "all" || item.areaId === area) &&
      (status === "all" ||
        item.status === status ||
        (status === "built" && (item.status === "existing" || item.status === "partial"))) &&
      programFeatureMatches(item, term),
  );
  // Keep the familiar grouping but put a named tool before matches in help text.
  if (term) {
    const rank = (item: ProgramFeature) => {
      const title = item.title.toLocaleLowerCase("da-DK");
      return title === term ? 0 : title.includes(term) ? 1 : 2;
    };
    visible.sort((a, b) => rank(a) - rank(b));
  }
  return (
    <main className="mx-auto w-full max-w-[1200px] min-w-0 space-y-5 p-3 pb-12 sm:p-6 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Funktionsoversigt</h1>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Vælg oversigt">
          <button
            type="button"
            className={button}
            aria-pressed={mode === "program"}
            onClick={() => (onModeChange ?? setMode)("program")}
          >
            GoFreyra
          </button>
          <button
            type="button"
            className={button}
            aria-pressed={mode === "skyhost"}
            onClick={() => (onModeChange ?? setMode)("skyhost")}
          >
            Skyhosts ti jobområder
          </button>
        </div>
      </header>
      <p className="text-sm">
        {projectId && projectName ? (
          <>
            Valgt naturprojekt er <strong>{projectName}</strong>.{" "}
            <Link to="/select" className="font-medium text-primary underline">
              Skift projekt
            </Link>
          </>
        ) : (
          "Vælg et værktøj først. Hvis det kræver en sag, kan du vælge den bagefter."
        )}
      </p>
      {mode === "program" ? (
        <>
          <div
            role="search"
            aria-label="Find funktion"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]"
          >
            <label className="grid min-w-0 gap-1 text-sm font-medium sm:col-span-2 lg:col-span-1">
              Søg efter en funktion
              <span className="relative min-w-0">
                <Search
                  aria-hidden="true"
                  size={18}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  className={control + " pl-10"}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  type="search"
                  placeholder="Fx ugeplan, vandløb eller fotos"
                />
              </span>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Arbejdsområde
              <select
                aria-label="Arbejdsområde"
                className={control}
                value={area}
                onChange={(e) => setArea(e.target.value)}
              >
                <option value="all">Alle arbejdsområder</option>
                {PROGRAM_AREAS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-medium">
              Vis funktioner
              <select
                aria-label="Vis funktioner"
                className={control}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="all">Alle funktioner</option>
                <option value="built">Kan åbnes</option>
                {Object.entries(statusLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 text-sm">
            <p role="status">
              <strong>
                {visible.length} {visible.length === 1 ? "funktion" : "funktioner"}
              </strong>
              <span className="text-muted-foreground"> · Adgang kontrolleres i hvert værktøj.</span>
            </p>
            {(query || area !== "all" || status !== "built") && (
              <button type="button" className={button} onClick={reset}>
                Nulstil søgning og filtre
              </button>
            )}
          </div>
          {!visible.length && (
            <div className="space-y-3">
              <p>
                Ingen funktioner matcher søgningen. Prøv et andet ord, eller medtag planlagte
                funktioner.
              </p>
              <button
                className={button}
                onClick={() => {
                  setQuery("");
                  setArea("all");
                  setStatus("all");
                }}
              >
                Vis alle funktioner igen
              </button>
            </div>
          )}
          {PROGRAM_AREAS.map((a) => {
            const items = visible.filter((item) => item.areaId === a.id);
            if (!items.length) return null;
            return (
              <details
                key={`${a.id}:${term}:${area}:${status}`}
                open={!!term || area !== "all" || (status !== "all" && status !== "built")}
                className="rounded-xl border bg-card px-4"
              >
                <summary
                  className={`min-h-11 cursor-pointer py-3 text-base font-semibold ${focus}`}
                >
                  {a.label}{" "}
                  <span className="text-sm font-normal text-muted-foreground">
                    ({items.length})
                  </span>
                </summary>
                <div className="divide-y border-t">
                  {items.map((item) => (
                    <FeatureCard key={item.id} item={item} projectId={projectId} />
                  ))}
                </div>
              </details>
            );
          })}
          <ProjectManagementLinks />
        </>
      ) : (
        <section aria-label="Skyhost-jobkortets funktioner" className="space-y-4">
          <p className="text-sm">
            De ti områder følger den eksisterende Skyhost-kortlægning. Her ser du deres plads i
            GoFreyra og det konkrete restarbejde.
          </p>
          <ol className="grid gap-3 md:grid-cols-2">
            {SKYHOST_JOB_AREAS.map((a, i) => (
              <li key={a.id} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
                <p className="text-sm text-muted-foreground">
                  Jobområde {i + 1} · {a.planned ? "Planlagt" : "Delvist samlet"}
                </p>
                <h2 className="text-lg font-semibold">{a.title}</h2>
                <p className="text-sm leading-6">{a.purpose}</p>
                <p className="text-sm">
                  <strong>Restarbejde: </strong>
                  {a.remaining}
                </p>
                <div className="flex flex-wrap gap-2">
                  {a.featureIds.map((id) => {
                    const feature = PROGRAM_FEATURES.find((f) => f.id === id)!;
                    return <FeatureAction key={id} item={feature} projectId={projectId} />;
                  })}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
function FeatureCard({ item, projectId }: { item: ProgramFeature; projectId?: string }) {
  const mapLink = projectMapShortcut(item, projectId);
  return (
    <article className="grid min-w-0 items-center gap-3 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,30%)]">
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-semibold">{item.title}</h2>
          <span className="text-xs font-medium text-muted-foreground">
            {statusLabels[item.status]}
          </span>
        </div>
        <p className="mt-1 text-sm leading-6">{item.purpose}</p>
        <p className="text-sm leading-6 text-muted-foreground">{item.output}</p>
      </div>
      <div className={mapLink ? "flex flex-col items-start gap-1 lg:items-end" : "lg:text-right"}>
        <FeatureAction item={item} projectId={projectId} />
        {mapLink && (
          <Link
            to={mapLink.to}
            search={mapLink.search}
            className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-primary underline underline-offset-4 ${focus}`}
          >
            <Map size={17} aria-hidden="true" className="shrink-0" />
            {projectId ? "Åbn projektets geodatakort" : "Vælg projekt til geodatakortet"}
          </Link>
        )}
      </div>
    </article>
  );
}
function FeatureAction({ item, projectId }: { item: ProgramFeature; projectId?: string }) {
  const link = programFeatureLink(item, projectId);
  if (!link)
    return (
      <p className="text-sm text-muted-foreground">
        {item.title}: {item.status === "unlinked" ? "afventer samling" : "planlagt"}, kan endnu ikke
        åbnes.
      </p>
    );
  const needsProject =
    "tool" in link.search ||
    (item.destination?.kind === "route" && item.destination.selectAt === link.to);
  return (
    <Link to={link.to} search={link.search} className={button + " text-primary"}>
      {needsProject ? `Vælg projekt til ${item.title}` : `Åbn ${item.title}`}
    </Link>
  );
}
