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

const title = "Kommunens førkontrol af den markerede brink";
const firstReason = "Kommunens foto viser den afmærkede beskyttelseszone.";
const returnReason = "Angiv hvilken del af afmærkningen kommunen har fotograferet.";
const correction =
  "Kommunens original viser afmærkningen ved den vestlige brink før byggearbejdet.";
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

test("vandløbssagens godkendte aflevering fastholder kommunens originale foto", async ({
  page,
  browser,
}) => {
  test.setTimeout(360_000);
  const { baseURL, apiUrl, naturePilot: pilot } = readHostedNaturePilot();
  const { users, projectId, organizationId, beforeId } = pilot;
  const scope = {
    p_project_id: projectId,
    p_organization_id: organizationId,
    p_action_id: beforeId,
  };
  const makeId = (name: string) => {
    const hex = createHash("sha256")
      .update(beforeId + "/report/" + name)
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
  const room = "/opgaver?foto=" + beforeId;
  await page.goto("/login?next=" + encodeURIComponent(room));
  await page.getByLabel("E-mail", { exact: true }).fill(users.municipality.email);
  await page.getByLabel("Adgangskode", { exact: true }).fill(users.municipality.password);
  const signIn = page.waitForRequest(
    (r) => new URL(r.url()).origin === apiUrl && new URL(r.url()).pathname === "/auth/v1/token",
  );
  await page.getByRole("button", { name: "Log ind", exact: true }).click();
  const key = await (await signIn).headerValue("apikey");
  if (!key) throw new Error("Pilotens offentlige API-nøgle mangler.");
  await expect(page).toHaveURL((url) => url.pathname + url.search === room);
  const [worker, manager] = await Promise.all([
    actor(apiUrl, key, users.fieldA),
    actor(apiUrl, key, users.manager),
  ]);
  const originals = async () =>
    rpc(worker, "list_work_order_photo_entries", {
      p_action_id: beforeId,
      p_after: null,
      p_limit: 100,
    });
  const image = await sharp(syntheticPhoto())
    .resize(78, 74)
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
  let external = (await originals()).find((p: { title: string }) => p.title === title);
  if (!external) {
    await page.getByLabel("Tag eller vælg billede").setInputFiles({
      name: "kommunens-syntetiske-brink.jpg",
      mimeType: "image/jpeg",
      buffer: image,
    });
    await page.getByLabel("Hvad viser billedet?").fill(title);
    await page
      .getByLabel("Bemærkning")
      .fill("Kommunal stedkontrol i den syntetiske beskyttelseszone.");
    await page.getByRole("button", { name: "Gem foto på opgaven" }).click();
    await expect(
      page
        .getByRole("figure")
        .filter({ has: page.getByRole("heading", { name: title, exact: true }) }),
    ).toContainText("Kommune");
    external = (await originals()).find((p: { title: string }) => p.title === title);
  }
  expect(external).toMatchObject({
    contributor_id: users.municipality.id,
    contributor_role: "municipality",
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
      .eq("action_id", beforeId)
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
  if (!plan || !assignment) throw new Error("Pilotens før-opgave mangler en plan eller tildeling.");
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
              startedSource: "Syntetisk førtilsyn ved byggepladsen.",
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
        actionId: beforeId,
        surveyRoundId: null,
        dataBasis: "synthetic",
        workType: "other",
        stage: "performed",
        actualDate: pilot.day,
        actualEndDate: null,
        method: "Visuel kontrol af markeringer",
        reach: "Vestlige brink ved kontrolpunktet",
        performedBy: "Vandløbsmedarbejder",
        sourceReference: "Feltregistrering og kommunens geotaggede originalfoto",
        evidenceIds: [],
        deviation: "",
        correctionReason: "",
        coverage: "limited",
        coverageDescription: "Syntetisk førtilsyn af den afmærkede strækning.",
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
      title: "Førkontrol af beskyttelseszonen",
      domain: "nature",
      fields: [{ key: "boundary", label: "Afmærkning ved brinken", type: "text", required: true }],
    },
    p_request_id: makeId("card-v1"),
  });
  const [observation] = await rpc(worker, "save_field_job_version", {
    ...scope,
    p_template_version_id: templates[0].id,
    p_expected_version: 0,
    p_values: { boundary: "Beskyttelseszonen er afmærket før arbejdets start." },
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

  const contexts = await Promise.all([
    browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: "block" }),
    browser.newContext({ baseURL, serviceWorkers: "block" }),
  ]);
  try {
    const [field, leader] = await Promise.all(contexts.map((c) => c.newPage()));
    await Promise.all([
      restrictPilotRequests(field, baseURL),
      restrictPilotRequests(leader, baseURL),
    ]);
    await Promise.all([
      login(field, users.fieldA, pilot.organization),
      login(leader, users.manager, pilot.organization),
    ]);
    const reviewUrl =
      "/app/projects/" + projectId + "?tab=handlinger&task=" + beforeId + "&work=submission";
    async function workerSubmission() {
      await field.goto("/opgaver?job=" + beforeId);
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
          "Førtilsynet afleveres til driftslederens gennemgang, version " + version + ".",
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
      workOrder: { actionId: beforeId, planVersionId: plan.id },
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
    expect(body).toContain("Førkontrol af beskyttelseszonen");
    expect(body.replace(/\s/g, "")).toContain(digest);
    const zipDownload = leader.waitForEvent("download");
    await leader
      .getByRole("button", { name: "Hent ZIP med verificerede originalfotos", exact: true })
      .click();
    const zipPath = await (await zipDownload).path();
    if (!zipPath) throw new Error("Originalarkivet mangler.");
    const originalFiles = readZip(await readFile(zipPath));
    expect([...originalFiles.values()].some((bytes) => image.equals(Buffer.from(bytes)))).toBe(
      true,
    );
    await writeFile(
      "tmp/riverbank-schema/report-acceptance.json",
      JSON.stringify(
        {
          actionId: beforeId,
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
        },
        null,
        2,
      ),
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
