import { createHash } from "node:crypto";

// Stable for one synthetic project, including recovery after a partial seed.
function fixtureId(projectId, key) {
  const bytes = createHash("sha256")
    .update(`gofreyra:nature-pilot:v1:${projectId}:${key}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
async function checked(call, operation) {
  const { data, error } = await call;
  if (error) throw new Error(`Naturtilsynsprøve: ${operation} (${error.code ?? "ukendt fejl"}).`);
  return data;
}

/** Call with provisioned synthetic accounts and a client signed in as the planner.
 * Both clients are injected. Nothing reads, stores, or returns credentials. */
export async function seedNatureInspectionPilot({
  admin,
  managerClient,
  organizationId,
  projectId,
  users,
  day,
  ids = {},
}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day).toISOString().slice(0, 10) !== day)
    throw new Error("Angiv en gyldig dato for tilsynet.");
  const roles = ["manager", "fieldA", "fieldB", "builder", "municipality"];
  if (roles.some((role) => !users[role]) || new Set(roles.map((role) => users[role])).size !== 5)
    throw new Error("Pilotprøven kræver fem særskilte testkonti.");
  const signedIn = await checked(managerClient.auth.getUser(), "kontrollér driftsleder");
  if (signedIn.user.id !== users.manager)
    throw new Error("Den indloggede driftsleder matcher ikke piloten.");
  await checked(
    admin
      .from("projects")
      .select("id")
      .eq("id", projectId)
      .eq("organization_id", organizationId)
      .single(),
    "kontrollér pilotsag",
  );
  const contributors = [];
  for (const [member, role] of [
    [users.builder, "site_manager"],
    [users.municipality, "municipality"],
  ]) {
    const data = await checked(admin.auth.admin.getUserById(member), "find bekræftet fotobidrager");
    if (!data.user.email || !data.user.email_confirmed_at)
      throw new Error("En fotobidrager mangler en bekræftet e-mailadresse.");
    contributors.push({ email: data.user.email, role });
  }
  const team = [
    [users.manager, "project_manager"],
    [users.fieldA, "field"],
    [users.fieldB, "field"],
  ];
  await checked(
    admin.from("organization_memberships").upsert(
      team.map(([user_id]) => ({ user_id, organization_id: organizationId, role: "viewer" })),
      { onConflict: "user_id,organization_id", ignoreDuplicates: true },
    ),
    "opret organisationstilknytninger",
  );
  await checked(
    admin.from("project_members").upsert(
      team.map(([user_id, role]) => ({ user_id, project_id: projectId, role })),
      { onConflict: "project_id,user_id", ignoreDuplicates: true },
    ),
    "opret roller på pilotsagen",
  );

  const key = (name) => fixtureId(projectId, name);
  const siteId = ids.siteId ?? key("site");
  const siteName = "Kontrolpunkt ved vandløbets beskyttelseszone";
  await checked(
    admin
      .from("sites")
      .upsert(
        {
          id: siteId,
          project_id: projectId,
          name: siteName,
          status: "active",
          centroid_lng: 9.4,
          centroid_lat: 56.1,
          geometry_geojson: { type: "Point", coordinates: [9.4, 56.1] },
        },
        { onConflict: "id", ignoreDuplicates: true },
      ),
    "opret fælles kontrolpunkt",
  );
  const beforeId = ids.beforeId ?? key("before"),
    duringId = ids.duringId ?? key("during"),
    afterId = ids.afterId ?? key("after");
  const jobs = [
    {
      id: beforeId,
      title: "Før arbejdet · dokumentér beskyttelseszonen",
      note: "Fotografér skiltning, afmærkning og brink før arbejdet starter.",
      person: users.fieldA,
      start: "09:00",
      end: "10:00",
    },
    {
      id: duringId,
      title: "Under arbejdet · tilsyn ved vandløbet",
      note: "Kontrollér afspærringen og dokumentér eventuelle spor i beskyttelseszonen.",
      person: users.fieldB,
      start: "10:00",
      end: "11:00",
    },
    {
      id: afterId,
      title: "Efter arbejdet · afslut tilsynet",
      note: "Gentag billedet fra kontrolpunktet og beskriv eventuelle ændringer på brinken.",
      person: users.fieldA,
      start: "11:00",
      end: "12:00",
    },
  ];
  if (new Set(jobs.map((job) => job.id)).size !== jobs.length)
    throw new Error("De tre opgaver skal have særskilte id'er.");
  await checked(
    admin.from("actions").upsert(
      jobs.map((job) => ({ id: job.id, project_id: projectId, site_id: siteId, title: job.title })),
      { onConflict: "id", ignoreDuplicates: true },
    ),
    "opret pilotens tre arbejdsordrer",
  );
  for (const job of jobs) {
    const scope = {
      p_action_id: job.id,
      p_organization_id: organizationId,
      p_project_id: projectId,
    };
    const request = (op) => key(job.id + ":" + op);
    const [plan] = await checked(
      managerClient.rpc("save_work_order_plan", {
        ...scope,
        p_expected_version: 0,
        p_plan: {
          schema: "freyra.work-order-plan/v1",
          title: job.title,
          description: "Syntetisk naturtilsyn ved byggeplads.",
          instructions: job.note,
          profile: "construction",
          responsibleId: users.manager,
          siteId,
          watercourseVersionId: null,
          locationNote: siteName,
          plannedStart: day,
          plannedEnd: day,
          visitTime: { start: job.start, end: job.end },
          priority: "medium",
          plannedMethod: "Fotografér fra det afmærkede kontrolpunkt mod vandløbet.",
          watercourse: null,
        },
        p_correction_reason: "",
        p_request_id: request("plan"),
      }),
      "gem planversion",
    );
    const [assignment] = await checked(
      managerClient.rpc("configure_work_order_assignment", {
        ...scope,
        p_expected_version: 0,
        p_plan_version_id: plan.id,
        p_mode: "person",
        p_candidate_user_ids: [job.person],
        p_source_group_version_id: null,
        p_reason: "Bemanding af syntetisk naturtilsyn",
        p_request_id: request("assignment"),
      }),
      "tildel feltmedarbejder",
    );
    for (const [version, targetStatus] of ["draft", "planned", "assigned"].entries()) {
      await checked(
        managerClient.rpc("mutate_work_order_lifecycle", {
          ...scope,
          p_expected_version: version,
          p_values: {
            operation: "transition",
            targetStatus,
            planVersionId: plan.id,
            assignmentVersionId: assignment.id,
            executionRevisionId: null,
          },
          p_request_id: request(targetStatus),
        }),
        "forbered opgavestatus",
      );
    }
    await checked(
      managerClient.rpc("save_work_order_access", {
        ...scope,
        p_user_id: users.manager,
        p_expected_version: 0,
        p_active: true,
        p_can_execute: false,
        p_can_review: true,
        p_reason: "Driftsleder gennemgår pilotens dokumentation.",
        p_request_id: request("review"),
      }),
      "tildel faglig gennemgang",
    );
    const phase = job.id === beforeId ? "before" : job.id === duringId ? "during" : "after";
    await checked(
      managerClient.rpc("set_work_order_photo_checkpoint", {
        p_action_id: job.id,
        p_checkpoint: siteName,
        p_phase: phase,
      }),
      "forbind fotojournalens kontrolpunkt og fase",
    );
    for (const contributor of contributors)
      await checked(
        managerClient.rpc("set_work_order_photo_contributor", {
          p_action_id: job.id,
          p_email: contributor.email,
          p_role: contributor.role,
        }),
        "tildel opgavespecifik fotoadgang",
      );
  }
  return { organizationId, projectId, siteId, beforeId, duringId, afterId, day };
}
