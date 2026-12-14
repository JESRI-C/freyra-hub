import { useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { AdvancedSettings } from "@/components/redesign/AdvancedSettings";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardHeader, Pill } from "@/components/ui-bits";
import {
  createProjectBaseline,
  getProjectBaseline,
  listProjectBaselines,
} from "@/lib/public-baseline.functions";
import type { Project } from "@/lib/supabase/types";
import { validateProjectPolygon } from "@/services/geo-service";
import { VerificationPlanPanel } from "./VerificationPlanPanel";
import { BaselineSourceData } from "./BaselineSourceData";
import { EnvironmentalLayers } from "@/components/maps/EnvironmentalLayers";

const statusLabels: Record<string, string> = {
  complete: "Tilgængelig",
  partial: "Delvis dækning",
  no_coverage: "Ingen dækning",
  not_configured: "Adgang mangler",
  not_implemented: "Afventer tilslutning",
  timeout: "Tidsgrænse overskredet",
  failed: "Hentning fejlede",
};
const availabilityLabel = (status: string) =>
  status === "complete" ? "hentet" : status === "partial" ? "delvist" : "ikke tilgængelig";

const coverageLabels: Record<string, string> = {
  complete: "fuld",
  partial: "delvis",
  none: "ingen",
  unknown: "uafklaret",
};

const evidenceLabels: Record<string, string> = {
  official_registration: "Officiel registrering",
  measurement: "Måledata",
  calculation: "Beregning",
  estimate: "Estimat",
  preview: "Foreløbigt eller manglende grundlag",
};

function readableError(): string {
  return "Datagrundlaget kunne ikke åbnes eller gemmes. Kontrollér adgangen til sagen, og prøv igen.";
}

/** Opening a saved version reads its manifest; only an explicit action fetches new sources. */
export function PublicBaselinePanel({
  project,
  canPersist = false,
  pinnedSnapshotId,
  awaitingPinnedSnapshot = false,
}: {
  project: Project;
  canPersist?: boolean;
  pinnedSnapshotId?: string;
  awaitingPinnedSnapshot?: boolean;
}) {
  const hasGeometry = validateProjectPolygon(project.geometry_polygon).valid;
  const today = new Date().toISOString().slice(0, 10);
  const [dateFrom, setDateFrom] = useState(project.start_date?.slice(0, 10) ?? today);
  const [dateTo, setDateTo] = useState(today);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pendingRequest = useRef<{ key: string; id: string } | null>(null);
  const queryClient = useQueryClient();
  const createBaseline = useServerFn(createProjectBaseline);
  const listBaselines = useServerFn(listProjectBaselines);
  const getBaseline = useServerFn(getProjectBaseline);

  const { user, orgId, loading, refreshing, authError } = useAuth();
  const canRead =
    !!user?.id &&
    !!orgId &&
    orgId === project.organization_id &&
    !loading &&
    !refreshing &&
    !authError;
  const scope = [user?.id, orgId] as const;
  const freshRead = { retry: false, staleTime: 0, gcTime: 0, refetchOnMount: "always" } as const;
  const versions = useQuery({
    queryKey: ["public-baselines", project.id, ...scope],
    queryFn: () => listBaselines({ data: { projectId: project.id } }),
    enabled: canRead,
    ...freshRead,
  });
  // A refetch error can leave the last successful data on both queries.
  const available =
    canRead &&
    !versions.error &&
    !versions.isPending &&
    !versions.isFetching &&
    !versions.isPaused &&
    !versions.isPlaceholderData &&
    versions.data?.every((version) => version.projectId === project.id)
      ? versions.data
      : undefined;
  const activeId =
    awaitingPinnedSnapshot || !available
      ? null
      : (pinnedSnapshotId ??
        available.find((version) => version.id === selectedId)?.id ??
        available[0]?.id ??
        null);
  const saved = useQuery({
    queryKey: ["public-baseline", project.id, activeId, ...scope],
    queryFn: () => getBaseline({ data: { projectId: project.id, snapshotId: activeId! } }),
    enabled: activeId !== null,
    ...freshRead,
  });

  const create = useMutation({
    mutationFn: async () => {
      const key = `${project.id}/${dateFrom}/${dateTo}`;
      if (pendingRequest.current?.key !== key)
        pendingRequest.current = { key, id: crypto.randomUUID() };
      return createBaseline({
        data: { projectId: project.id, dateFrom, dateTo, requestId: pendingRequest.current.id },
      });
    },
    onSuccess: async (snapshot) => {
      pendingRequest.current = null;
      setSelectedId(snapshot.id);
      queryClient.setQueryData(["public-baseline", project.id, snapshot.id, ...scope], snapshot);
      await queryClient.invalidateQueries({ queryKey: ["public-baselines", project.id] });
    },
    retry: false,
  });

  const error = create.error ?? versions.error ?? saved.error;
  const snapshot =
    activeId !== null &&
    !saved.error &&
    !saved.isPaused &&
    !saved.isFetching &&
    !saved.isPlaceholderData &&
    saved.data?.id === activeId &&
    saved.data.projectId === project.id
      ? saved.data
      : null;

  return (
    <>
      <Card>
        <CardHeader
          title="Offentligt datagrundlag"
          subtitle="Gem en dateret version før drone- og feltverifikation"
        />
        <div className="flex flex-col gap-4 px-5 pb-5">
          {awaitingPinnedSnapshot && (
            <p role="status" className="text-sm">
              Åbner den valgte undersøgelses præcise kildeversion. Der vises ikke en anden version i
              stedet.
            </p>
          )}
          {pinnedSnapshotId && (
            <p className="text-sm text-primary">
              Du ser den valgte undersøgelses fastlåste datagrundlag.{" "}
              <Link
                to="/app/projects/$slug"
                params={{ slug: project.slug ?? project.id }}
                search={{ step: "baseline" }}
                className="underline"
              >
                Se alle sagens kildeversioner
              </Link>
            </p>
          )}
          <AdvancedSettings
            description="Fra dato er periodens begyndelse; standard er sagens startdato eller i dag. Til dato er periodens slutning; standard er i dag. En ny hentning opretter en ny version og ændrer ikke tidligere versioner."
            onReset={() => {
              setDateFrom(project.start_date?.slice(0, 10) ?? today);
              setDateTo(today);
            }}
            disabled={create.isPending}
          >
            <p className="text-sm text-muted-foreground">
              Vælg den periode, undersøgelsen skal omfatte. En gemt version bevarer sine kilder og
              geometri; nye oplysninger gemmes i en ny version.
            </p>
            {canPersist && (
              <div className="text-sm space-y-1">
                {!hasGeometry && (
                  <p>Afgræns først projektområdet, og vælg den officielle vandløbsreference.</p>
                )}
                <Link
                  to="/app/projects/geometry/$slug"
                  params={{ slug: project.slug ?? project.id }}
                  className="underline"
                >
                  Afgræns område og vælg vandløbsreference
                </Link>
              </div>
            )}
            {canPersist ? (
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-sm space-y-1">
                  <span className="block">Fra dato</span>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(event) => setDateFrom(event.target.value)}
                    disabled={create.isPending}
                    className="rounded border bg-background p-2"
                  />
                </label>
                <label className="text-sm space-y-1">
                  <span className="block">Til dato</span>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(event) => setDateTo(event.target.value)}
                    disabled={create.isPending}
                    className="rounded border bg-background p-2"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => create.mutate()}
                  disabled={
                    create.isPending || !hasGeometry || !dateFrom || !dateTo || dateFrom > dateTo
                  }
                  className="rounded bg-primary text-primary-foreground px-4 py-2 text-sm disabled:opacity-50"
                >
                  {create.isPending ? "Henter datagrundlag …" : "Hent og gem ny version"}
                </button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Du har læseadgang til sagens gemte kildeversioner.
              </p>
            )}
          </AdvancedSettings>
          {error && (
            <div role="alert" className="text-sm text-destructive">
              {readableError()}
            </div>
          )}
          {canRead && (versions.isPending || versions.isFetching) && (
            <p className="text-sm text-muted-foreground">Henter gemte versioner …</p>
          )}
          {available?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Der er endnu intet gemt datagrundlag for denne sag.
            </p>
          )}
          {!!available?.length && !saved.error && (
            <label className="block text-sm space-y-1">
              <span className="block">Gemt version</span>
              <select
                value={activeId ?? ""}
                disabled={!!pinnedSnapshotId || awaitingPinnedSnapshot}
                onChange={(event) => setSelectedId(event.target.value)}
                className="rounded border bg-background p-2 max-w-full"
              >
                {pinnedSnapshotId &&
                  !available.some((version) => version.id === pinnedSnapshotId) && (
                    <option value={pinnedSnapshotId}>Undersøgelsens fastlåste version</option>
                  )}
                {available.map((version) => (
                  <option key={version.id} value={version.id}>
                    Version {version.version} ·{" "}
                    {new Date(version.createdAt).toLocaleString("da-DK")}
                  </option>
                ))}
              </select>
            </label>
          )}
          {saved.isFetching && (
            <p className="text-sm text-muted-foreground">Åbner gemt datagrundlag …</p>
          )}
          {snapshot && (
            <div className="order-first space-y-3">
              <div className="text-sm">
                <strong>Version {snapshot.version}</strong> · {snapshot.manifest.period.from}–
                {snapshot.manifest.period.to}
                <p className="text-muted-foreground">
                  Kildernes datadatoer og dækning kan være forskellige. Gemte oplysninger er et
                  grundlag for faglig gennemgang.
                </p>
              </div>
              <EnvironmentalLayers snapshot={snapshot} projectId={project.id} />
              {snapshot.manifest.sources.map((source) => (
                <div key={source.id} className="rounded border p-3 space-y-2">
                  <div className="flex justify-between gap-3 text-sm">
                    <strong>
                      {source.id === "dmi-historical"
                        ? "DMI – nedbør fra målestation"
                        : `${source.provider} · ${source.dataset}`}
                    </strong>
                    <Pill tone={source.status === "complete" ? "info" : "warning"}>
                      {availabilityLabel(source.status)}
                    </Pill>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {statusLabels[source.status] ?? "Kildestatus ukendt"}
                    {source.retrieval?.mode === "saved_fallback"
                      ? " · Gemt kilde"
                      : source.retrieval?.mode === "cache"
                        ? " · Genbrugt kildesvar"
                        : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {source.mode === "error" ? "Kontrolleret" : "Hentet"}{" "}
                    {new Date(source.fetchedAt).toLocaleString("da-DK")} ·{" "}
                    {source.mode === "live"
                      ? "Offentlig kilde"
                      : source.mode === "import"
                        ? "Importeret kilde"
                        : "Manglende eller foreløbigt grundlag"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {evidenceLabels[source.quality.evidenceKind]} · Geografisk dækning:{" "}
                    {coverageLabels[source.coverage.spatial]} · Tidsdækning:{" "}
                    {coverageLabels[source.coverage.temporal]}
                  </p>
                  {source.coverage.observedFrom && source.coverage.observedTo && (
                    <p className="text-xs text-muted-foreground">
                      Dataperiode: {source.coverage.observedFrom.slice(0, 10)}–
                      {source.coverage.observedTo.slice(0, 10)}
                      {source.coverage.returnedCount !== null &&
                        ` · ${source.coverage.returnedCount} dataposter`}
                    </p>
                  )}
                  {source.quality.warnings.map((warning, index) => (
                    <p key={index} className="text-xs text-muted-foreground">
                      {warning}
                    </p>
                  ))}
                  {source.error && (
                    <p className="text-xs text-destructive">{source.error.message}</p>
                  )}
                  <BaselineSourceData source={source} />
                  {source.sourceUrl?.startsWith("https://") && (
                    <a
                      href={source.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs underline"
                    >
                      Åbn kilde
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
      {snapshot && <VerificationPlanPanel key={snapshot.id} snapshot={snapshot} />}
    </>
  );
}
