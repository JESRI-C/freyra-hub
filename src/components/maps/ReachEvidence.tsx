import type { SubmissionVersion } from "@/lib/work-order-submission";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import {
  getProjectWorkOrderReviewContext,
  listProjectWorkOrderSubmissions,
} from "@/lib/work-order-submission.functions";
import type { WatercoursePhoto } from "@/services/project-media-service";
import type { WatercourseObservation } from "@/services/watercourse-observations";
import { matchReachSources } from "./reach-evidence";
import type { Scope } from "./reach-selection";

export function ReachEvidence({
  scope,
  actorId,
  actionId,
  observation,
  photos,
}: {
  scope: Scope;
  actorId: string;
  actionId: string;
  observation: WatercourseObservation;
  photos: WatercoursePhoto[];
}) {
  const readReview = useServerFn(getProjectWorkOrderReviewContext);
  const readSubmission = useServerFn(listProjectWorkOrderSubmissions);
  const result = useQuery({
    queryKey: [
      "reach-evidence",
      actorId,
      scope.organizationId,
      scope.projectId,
      actionId,
      observation.id,
    ],
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const task = { ...scope, actionId };
      const review = await readReview({ data: task });
      signal.throwIfAborted();
      if (
        review.user_id !== actorId ||
        review.action_id !== actionId ||
        review.project_id !== scope.projectId ||
        review.organization_id !== scope.organizationId
      )
        throw new Error("Forkert sag");
      if (
        !review.packet ||
        !review.state ||
        !["approved", "submitted"].includes(review.state.status)
      )
        return null;
      const rows: SubmissionVersion[] = [];
      let beforeVersion: number | null = null;
      do {
        const page: { items: SubmissionVersion[]; nextBeforeVersion: number | null } =
          await readSubmission({
            data: { ...task, beforeVersion, pageSize: 5 },
          });
        signal.throwIfAborted();
        if (!page.items.length || page.items[0].version !== review.packet.version - rows.length)
          return null;
        rows.push(...page.items);
        beforeVersion = page.nextBeforeVersion;
        if (beforeVersion !== null && beforeVersion !== rows.at(-1)?.version) return null;
      } while (beforeVersion !== null && rows.length < review.packet.version);
      if (beforeVersion !== null || rows.length !== review.packet.version) return null;
      const [packet, ...previous] = rows;
      return { review, packet, previous };
    },
  });
  if (result.isError)
    return (
      <p role="alert">
        Afleveringens kilder kunne ikke kontrolleres. Kontrollér adgangen til jobbet.
      </p>
    );
  if (result.isFetching || !result.isFetchedAfterMount)
    return <p role="status">Kontrollerer kilder i afleveringen…</p>;
  const data = result.data;
  const link =
    data?.packet &&
    matchReachSources(
      { ...scope, actorId, actionId },
      observation,
      photos,
      data.review,
      data.packet,
      data.previous,
    );
  if (!link)
    return (
      <p role="status">
        Kilderne kan ikke bekræftes. Kontrollér afleveringens historik og fotokoblinger.
      </p>
    );
  return (
    <div className="space-y-1 text-sm [overflow-wrap:anywhere]" aria-label="Kilder i afleveringen">
      <p className="font-semibold">
        {link.matches.length} fælles originaler i aflevering v{link.version}
      </p>
      {link.approval ? (
        <p>
          Godkendt af {link.approval.reviewer} · {link.approval.reviewedAt}
        </p>
      ) : (
        <p role="status">
          Afventer faglig gennemgang. Ingen godkendelse eller rapport fra denne aflevering.
        </p>
      )}
      <details>
        <summary className="cursor-pointer py-2">Vis dokumentationsversioner</summary>
        <p>
          Aflevering {link.submissionId}
          {link.approval && " · Gennemgang " + link.approval.id}
        </p>
        {link.matches.map((m) => (
          <div key={m.sourceId} className="mt-2 border-t pt-2">
            <p>
              Registrering {m.registrationId} · v{m.registrationVersion}
            </p>
            <p>Medie {m.mediaId}</p>
            <p>
              Bilag v{m.evidenceVersion} · {link.approval ? "Rapportkilde" : "Mulig kilde"}{" "}
              {m.sourceId}
            </p>
            <p>SHA-256 {m.sha256}</p>
          </div>
        ))}
      </details>
      <p className="text-xs">
        Fotomatch bekræfter kun fælles originaler. Kortobservationen har sin egen faglige vurdering.
      </p>
    </div>
  );
}
