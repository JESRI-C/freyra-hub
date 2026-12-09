import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import sharp from "sharp";
import { login, type FixtureActor } from "./disposable-local-fixture";
import {
  readHostedNaturePilot,
  restrictPilotRequests,
  verifyHostedPilotBuild,
} from "./nature-pilot-hosted-fixture";
import { syntheticPhoto } from "./synthetic-photo";
import { readZip } from "./read-zip";

const title = "Afspærring set fra byggepladsen";
const firstReason = "Byggeledelsens foto viser den afmærkede beskyttelseszone.";
const returnReason = "Angiv hvilken del af afmærkningen byggeledelsen har fotograferet.";
const correction =
  "Byggeledelsens original viser afmærkningen ved den vestlige brink under byggearbejdet.";
const approved =
  "Driftslederen har gennemgået den præciserede stedreference og det verificerede originalfoto.";

async function rpc(client: SupabaseClient, name: string, args: Record<string, unknown>) {
  const result = await client.rpc(name, args);
  if (result.error)
    throw new Error(name + " · " + result.error.code + " · " + result.error.message);
  return result.data;
}

async function actor(url: string, key: string, user: FixtureActor) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const result = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (result.error || result.data.user?.id !== user.id)
    throw new Error("Pilotens rolle kunne ikke verificeres.");
  return client;
}

async function action(page: Page, button: string, reason: string, isReview: boolean) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page
    .getByLabel(
      isReview
        ? "Gennemgået omfang, resultat og eventuelle mangler"
        : "Begrundelse for afleveringshandlingen",
      { exact: true },
    )
    .fill(reason);
  await page.getByRole("button", { name: "Gem afleveringshandling", exact: true }).click();
}

test("vandløbssagens godkendte aflevering fastholder byggeledelsens originale foto", async ({
  page,
  browser,
}) => {
  test.setTimeout(360_000);
  const { baseURL, apiUrl, naturePilot: pilot } = readHostedNaturePilot();
  const { users, projectId, organizationId, duringId } = pilot;
  const scope = {
    p_project_id: projectId,
    p_organization_id: organizationId,
    p_action_id: duringId,
  };
  const makeId = (name: string) => {
    const hex = createHash("sha256")
      .update(duringId + "/report/" + name)
      .digest("hex");
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "4" + hex.slice(13, 16),
      "8" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
  };
  await restrictPilotRequests(page, baseURL);
  await verifyHostedPilotBuild(page, baseURL);
  const signIn = page.waitForRequest(
    (r) => new URL(r.url()).origin === apiUrl && new URL(r.url()).pathname === "/auth/v1/token",
  );
  await login(page, users.fieldA, pilot.organization);
  const key = await (await signIn).headerValue("apikey");
  if (!key) throw new Error("Pilotens offentlige API-nøgle mangler.");
  const [worker, manager] = await Promise.all([
    actor(apiUrl, key, users.fieldA),
    actor(apiUrl, key, users.manager),
  ]);
  const originals = async () =>
    rpc(worker, "list_work_order_photo_entries", {
      p_action_id: duringId,
      p_after: null,
      p_limit: 100,
    });
  const image = await sharp(syntheticPhoto())
    .jpeg()
    .withExif({
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "56/1 6/1 3/1",
        GPSLongitudeRef: "E",
        GPSLongitude: "9/1 24/1 3/1",
      },
    })
    .toBuffer();
  const digest = createHash("sha256").update(image).digest("hex");
  const external = (await originals()).find((p: { title: string }) => p.title === title);
  if (!external)
    throw new Error(
      "Byggeledelsens originale offlinefoto er endnu ikke verificeret i pilotens fotolog.",
    );
  expect(external).toMatchObject({
    contributor_id: users.builder.id,
    contributor_role: "site_manager",
    sha256: digest,
  });
  const state = async () => (await rpc(worker, "get_work_order_review_context", scope)).state;
  const packets = async () =>
    rpc(worker, "list_work_order_submissions", {
      ...scope,
      p_before_version: null,
      p_page_size: 5,
    });
  const latest = async (table: string, fields: string) => {
    const result = await worker
      .from(table)
      .select(fields)
      .eq("action_id", duringId)
      .eq("project_id", projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (result.error) throw new Error(table + " · " + result.error.code);
    return result.data as unknown as {
      id: string;
      version: number;
      workspace_entry_id: string;
    } | null;
  };
  const plan = await latest("work_order_plan_versions", "id,version");
  const assignment = await latest("work_order_assignment_versions", "id,version");
  if (!plan || !assignment)
    throw new Error("Pilotens omplanlagte opgave mangler en plan eller tildeling.");
  expect(assignment.version).toBeGreaterThan(1);
  let execution = await latest("work_order_execution_bindings", "workspace_entry_id,version");
  let step = await state();
  async function transition(target: string) {
    step = await state();
    await rpc(worker, "mutate_work_order_lifecycle", {
      ...scope,
      p_expected_version: step.version,
      p_values: {
        operation: "transition",
        targetStatus: target,
        planVersionId: plan!.id,
        assignmentVersionId: assignment!.id,
        executionRevisionId: execution?.workspace_entry_id ?? null,
        ...(target === "started"
          ? {
              startedAt: pilot.day + "T08:00:00Z",
              startedSource: "Syntetisk tilsyn under arbejdet ved byggepladsen.",
            }
          : {}),
      },
      p_request_id: makeId(target + step.version),
    });
  }
  if (step.status === "assigned") await transition("started");
  if (!execution)
    [execution] = await rpc(worker, "save_work_order_execution", {
      ...scope,
      p_plan_version_id: plan.id,
      p_expected_plan_version: plan.version,
      p_expected_version: 0,
      p_execution: {
        schema: "freyra.action-execution/v1",
        actionId: duringId,
        surveyRoundId: null,
        dataBasis: "synthetic",
        workType: "other",
        stage: "performed",
        actualDate: pilot.day,
        actualEndDate: null,
        method: "Visuel kontrol af markeringer",
        reach: "Vestlige brink ved kontrolpunktet",
        performedBy: "Vandløbsmedarbejder",
        sourceReference: "Feltregistrering og byggeledelsens geotaggede originalfoto",
        evidenceIds: [],
        deviation: "",
        correctionReason: "",
        coverage: "limited",
        coverageDescription: "Syntetisk tilsyn under arbejdet af den afmærkede strækning.",
      },
      p_performed_by_id: users.fieldA.id,
      p_deviation_reason: "",
      p_expected_assignment_version_id: assignment.id,
      p_expected_assignment_version: assignment.version,
      p_request_id: makeId("execution"),
    });
  if (!execution) throw new Error("Udførelsesrevision mangler.");
  const templates = await rpc(manager, "save_field_job_template_version", {
    p_project_id: projectId,
    p_organization_id: organizationId,
    p_template_id: makeId("card"),
    p_expected_version: 0,
    p_definition: {
      schema: "freyra.field-job-template/v1",
      title: "Kontrol af beskyttelseszonen under byggearbejdet",
      domain: "nature",
      fields: [{ key: "boundary", label: "Afmærkning ved brinken", type: "text", required: true }],
    },
    p_request_id: makeId("card-v1"),
  });
  const [observation] = await rpc(worker, "save_field_job_version", {
    ...scope,
    p_template_version_id: templates[0].id,
    p_expected_version: 0,
    p_values: { boundary: "Beskyttelseszonen er afmærket under arbejdet." },
    p_status: "recorded",
    p_correction_reason: "",
    p_request_id: makeId("observation-v1"),
  });
  const bind = (version: number, reason: string) =>
    rpc(worker, "save_work_order_evidence", {
      ...scope,
      p_evidence_id: makeId("evidence"),
      p_expected_version: version,
      p_observation_version_id: observation.id,
      p_upload_id: external.id,
      p_execution_revision_id: execution!.workspace_entry_id,
      p_state: "attached",
      p_reason: reason,
      p_request_id: makeId("binding-" + version),
    });
  if (!(await latest("work_order_evidence_versions", "id,version"))) await bind(0, firstReason);
  if ((await state()).status === "started") await transition("performed");

  const leaderContext = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const field = page;
    const leader = await leaderContext.newPage();
    await restrictPilotRequests(leader, baseURL);
    await login(leader, users.manager, pilot.organization);
    const reviewUrl =
      "/app/projects/" + projectId + "?tab=handlinger&task=" + duringId + "&work=submission";
    async function workerSubmission() {
      await field.goto("/opgaver?job=" + duringId);
      await field.getByRole("button", { name: "Gå til aflevering", exact: true }).click();
    }
    const awaitStatus = (status: string) =>
      expect.poll(async () => (await state()).status).toBe(status);
    for (const version of [1, 2]) {
      step = await state();
      const saved = await packets();
      if (version === 2 && step.status === "returned") {
        await workerSubmission();
        await action(
          field,
          "Genåbn til rettelse",
          "Feltmedarbejderen præciserer dokumentationen af den vestlige brink.",
          false,
        );
        await awaitStatus("reopened");
        step = await state();
      }
      if (version === 2 && step.status === "reopened") {
        const attached = await latest("work_order_evidence_versions", "version,id");
        if (attached?.version === 1) await bind(1, correction);
        await transition("performed");
        step = await state();
      }
      if (!saved.some((s: { version: number }) => s.version === version)) {
        const basis = await rpc(worker, "get_work_order_submission_context", scope);
        expect(basis.gaps).toEqual([]);
        await workerSubmission();
        await field
          .getByLabel("Bemærkning til afleveringen", { exact: true })
          .fill(version === 1 ? firstReason : correction);
        await field.getByRole("button", { name: "Gem afleveringsversion", exact: true }).click();
        await expect(
          field.getByRole("heading", { name: "Afleveringsversion " + version, exact: true }),
        ).toBeVisible();
      }
      const currentPackets = await packets();
      const currentVersion = Math.max(...currentPackets.map((s: { version: number }) => s.version));
      if (currentVersion !== version) continue;
      if (step.status === "performed") {
        await workerSubmission();
        await action(
          field,
          "Aflevér til gennemgang",
          "Byggepladstilsynet afleveres til driftslederens gennemgang, version " + version + ".",
          false,
        );
        await awaitStatus("submitted");
      }
      if ((await state()).status === "submitted") {
        await leader.goto(reviewUrl);
        await action(
          leader,
          version === 1 ? "Returnér med mangler" : "Godkend denne aflevering",
          version === 1 ? returnReason : approved,
          true,
        );
        await awaitStatus(version === 1 ? "returned" : "approved");
      }
    }
    const result = await rpc(worker, "get_work_order_review_context", scope);
    expect(result.state).toMatchObject({ status: "approved", created_by: users.manager.id });
    expect(
      result.recent_reviews.map((r: { state: { status: string }; submission_version: number }) => [
        r.state.status,
        r.submission_version,
      ]),
    ).toEqual([
      ["approved", 2],
      ["returned", 1],
    ]);
    const [v2, v1] = await packets();
    expect(v1.snapshot.evidence[0].reason).toBe(firstReason);
    expect(v2.snapshot.evidence[0].reason).toBe(correction);
    const pin = v2.snapshot.evidence[0].original_snapshot;
    expect(pin).toMatchObject({
      uploadId: external.id,
      sha256: digest,
      storagePath: external.storage_path,
      sizeBytes: image.length,
      workOrder: { actionId: duringId, planVersionId: plan.id },
    });
    expect(pin.capture.originalPosition.lat).toBeCloseTo(56.10083, 4);
    expect(pin.capture.originalPosition.lng).toBeCloseTo(9.40083, 4);
    expect(v1.snapshot.evidence[0].original_snapshot).toEqual(pin);
    await leader.goto(reviewUrl);
    await leader
      .getByRole("button", { name: "Klargør rapportkladde for afleveringsversion 2", exact: true })
      .click();
    await leader.getByRole("link", { name: "Åbn den gemte rapport", exact: true }).click();
    await expect(leader).toHaveURL(/\/app\/reports\/preview\?/);
    const url = new URL(leader.url());
    expect(url.searchParams.get("report")).toBeTruthy();
    expect(url.searchParams.get("version")).toMatch(/^\d+$/);
    await leader.goto(url.href);
    const pdfDownload = leader.waitForEvent("download");
    await leader.getByRole("button", { name: "PDF", exact: true }).click();
    const pdfPath = await (await pdfDownload).path();
    if (!pdfPath) throw new Error("Rapportens PDF mangler.");
    const pdf = getDocument({
      data: new Uint8Array(await readFile(pdfPath)),
      useSystemFonts: false,
    });
    const doc = await pdf.promise;
    let body = "";
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const content = await (await doc.getPage(i)).getTextContent();
        body += content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
      }
    } finally {
      await pdf.destroy();
    }
    expect(body).toContain("Kontrol af beskyttelseszonen under byggearbejdet");
    expect(body.replace(/\s/g, "")).toContain(digest);
    const zipDownload = leader.waitForEvent("download");
    await leader
      .getByRole("button", { name: "Hent ZIP med verificerede originalfotos", exact: true })
      .click();
    const zipPath = await (await zipDownload).path();
    if (!zipPath) throw new Error("Originalarkivet mangler.");
    const originalFiles = readZip(await readFile(zipPath));
    const stored = JSON.parse(originalFiles.get("rapportversion.json")!.toString("utf8"));
    const inputs = JSON.parse(originalFiles.get("inputversioner.json")!.toString("utf8"));
    expect(stored.report_id).toBe(url.searchParams.get("report"));
    expect(stored.version).toBe(Number(url.searchParams.get("version")));
    expect(stored.content.workOrderApproval).toEqual(inputs);
    expect(inputs).toMatchObject({
      actionId: duringId,
      submissionId: v2.id,
      submissionVersion: 2,
      reviewId: result.state.id,
      basisHash: v2.basis_hash,
    });
    expect([...originalFiles.values()].some((bytes) => image.equals(Buffer.from(bytes)))).toBe(
      true,
    );
    await writeFile(
      "tmp/riverbank-schema/report-acceptance.json",
      JSON.stringify(
        {
          actionId: duringId,
          returnedVersion: v1.version,
          approvedVersion: v2.version,
          reportUrl: url.href,
          photoId: external.id,
          photoRole: external.contributor_role,
          pdfContainsOriginalHash: true,
          zipEqualsUploadedOriginal: true,
          sha256: digest,
          bytes: image.length,
          gps: pin.capture.originalPosition,
          planVersion: plan.version,
          assignmentVersion: assignment.version,
          returnLifecycleId: result.recent_reviews[1].state.id,
          approvalLifecycleId: result.state.id,
          firstSubmissionId: v1.id,
          approvedSubmissionId: v2.id,
        },
        null,
        2,
      ),
    );
  } finally {
    await leaderContext.close();
  }
});
