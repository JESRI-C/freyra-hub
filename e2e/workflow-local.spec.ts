import { expect, test, type Dialog, type Locator, type Page, type Route } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { checkWorkflowReport } from "./check-workflow-report";
import { fixture, login, type FixtureActor, type LocalFixture } from "./disposable-local-fixture";
import { syntheticPhoto, syntheticFieldJpeg } from "./synthetic-photo";
import { readZip } from "./read-zip";

async function localActor(data: LocalFixture, actor: FixtureActor) {
  if (!actor?.email?.endsWith("@example.test") || !actor.id || !actor.password)
    throw new Error("A synthetic local account is required.");
  const client = createClient(data.api.url, data.api.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const login = await client.auth.signInWithPassword({
    email: actor.email,
    password: actor.password,
  });
  if (login.error || !login.data.session || login.data.user.id !== actor.id)
    throw new Error("Synthetic account authentication failed.");
  return client;
}

async function verifyPrivateOriginal(
  data: LocalFixture,
  worker: SupabaseClient,
  upload: { id: string; storage_path: string },
  expectedHash: string,
) {
  const { projectId, actionId } = data.workflow;
  const path = upload.storage_path;
  if (path !== `${projectId}/field-uploads/${upload.id}/original`)
    throw new Error("Unexpected synthetic original location.");
  const readRows = (client: SupabaseClient) =>
    Promise.all([
      client.from("projects").select("id").eq("id", projectId),
      client.from("actions").select("id").eq("project_id", projectId).eq("id", actionId),
      client.from("field_photo_uploads").select("id").eq("id", upload.id),
    ]);
  const permitted = await readRows(worker);
  if (!permitted.every((result) => !result.error && result.data.length === 1))
    throw new Error("The employee could not read the synthetic case, job and photo record.");
  // Use the same authenticated Storage API for both actors. A signed URL would
  // carry its own permission and cannot demonstrate per-user isolation.
  const original = await worker.storage.from("project-media").download(path);
  if (
    original.error ||
    createHash("sha256")
      .update(new Uint8Array(await original.data.arrayBuffer()))
      .digest("hex") !== expectedHash
  )
    throw new Error("The employee could not retrieve the exact synthetic original.");

  if (
    [data.field, data.manager, data.registryAdmin].some((actor) => actor.id === data.outsider?.id)
  )
    throw new Error("The outsider must be an independent synthetic account.");
  const outsider = await localActor(data, data.outsider);
  try {
    const hidden = await readRows(outsider);
    if (!hidden.every((result) => !result.error && result.data.length === 0))
      throw new Error("The synthetic case, job and photo record must be hidden from the outsider.");
    const denied = await outsider.storage.from("project-media").download(path);
    // Storage may mask an inaccessible object as missing, including an API
    // status of 404 inside an HTTP 400 response. Network failures never pass.
    const error = denied.error;
    if (
      denied.data !== null ||
      error?.name !== "StorageApiError" ||
      !(
        error.status === 403 ||
        error.status === 404 ||
        (error.status === 400 &&
          ["403", "404", "AccessDenied", "NoSuchKey"].includes(String(error.statusCode)))
      )
    )
      throw new Error("Private Storage must explicitly deny the outsider access to the original.");
  } finally {
    await outsider.auth.signOut({ scope: "local" });
  }
  const anonymous = createClient(data.api.url, data.api.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const loggedOut = await readRows(anonymous);
  if (!loggedOut.every(({ data, error }) => (error ? error.code === "42501" : data?.length === 0)))
    throw new Error("Synthetic case data must not be readable without a session.");
  const guest = await anonymous.storage.from("project-media").download(path);
  if (
    guest.data !== null ||
    guest.error?.name !== "StorageApiError" ||
    !(
      [401, 403, 404].includes(Number(guest.error.status)) ||
      (guest.error.status === 400 &&
        ["401", "403", "404", "NoSuchKey", "AccessDenied"].includes(String(guest.error.statusCode)))
    )
  )
    throw new Error("Private Storage must explicitly deny an anonymous original download.");
  console.info("workflow checkpoint: case and original denied to outsider and signed-out reader");
}

async function checkSelfReview(worker: SupabaseClient, data: LocalFixture) {
  const { actionId, projectId, organizationId } = data.workflow;
  const scope = { action_id: actionId, project_id: projectId, organization_id: organizationId };
  const packet = await worker
    .from("work_order_submission_versions")
    .select("id,plan_version_id,assignment_version_id,execution_revision_id,created_by")
    .match(scope)
    .eq("version", 1)
    .single();
  if (packet.error || packet.data.created_by !== data.field.id)
    throw new Error("The employee must be the author of the first synthetic packet.");
  const current = async () => {
    const row = await worker
      .from("work_order_lifecycle_versions")
      .select("id,status,version,submission_version_id")
      .match(scope)
      .order("version", { ascending: false })
      .limit(1)
      .single();
    if (row.error) throw new Error("Synthetic submission state unavailable.");
    return row.data;
  };
  const submitted = await current();
  expect(submitted).toMatchObject({ status: "submitted", submission_version_id: packet.data.id });
  const decision = await worker.rpc("mutate_work_order_lifecycle", {
    p_action_id: actionId,
    p_project_id: projectId,
    p_organization_id: organizationId,
    p_expected_version: submitted.version,
    p_request_id: randomUUID(),
    p_values: {
      operation: "review",
      targetStatus: "approved",
      submissionVersionId: packet.data.id,
      planVersionId: packet.data.plan_version_id,
      assignmentVersionId: packet.data.assignment_version_id,
      executionRevisionId: packet.data.execution_revision_id,
      reviewScope: "execution_and_documentation",
      reason: "Syntetisk kontrol af adskillelse mellem egen udførelse og godkendelse.",
    },
  });
  expect(decision.error?.code).toBe("42501");
  expect(await current()).toEqual(submitted);
  console.info("workflow checkpoint: self-approval denied and submission unchanged");
}

async function otherJobs(worker: SupabaseClient, data: LocalFixture) {
  const { actionId, projectId } = data.workflow;
  const jobs = await worker
    .from("actions")
    .select("*")
    .eq("project_id", projectId)
    .neq("id", actionId)
    .order("id");
  if (jobs.error || !jobs.data.some((job) => job.id === data.startActionId))
    throw new Error("The independent synthetic job must be visible for comparison.");
  // These histories are append-only. Compare their identities before and after
  // this flow, independently of any changes made by earlier planning tests.
  const histories = await Promise.all(
    [
      "work_order_lifecycle_versions",
      "work_order_plan_versions",
      "work_order_assignment_versions",
      "work_order_time_versions",
      "work_order_material_versions",
      "work_order_visit_results",
      "work_order_submission_versions",
      "work_order_evidence_versions",
      "field_job_versions",
    ].map(async (table) => {
      const rows = await worker
        .from(table)
        .select("id,action_id")
        .eq("project_id", projectId)
        .neq("action_id", actionId)
        .order("id");
      if (rows.error) throw new Error("Could not compare synthetic job histories.");
      return rows.data;
    }),
  );
  if (!histories[0].some((row) => row.action_id === data.startActionId))
    throw new Error("The independent synthetic job must have a visible history.");
  const photos = await worker
    .from("field_photo_uploads")
    .select("id,captured_action_id,received_at,payload")
    .eq("project_id", projectId)
    .neq("captured_action_id", actionId)
    .order("id");
  if (photos.error) throw new Error("Could not compare synthetic photo records.");
  return { jobs: jobs.data, histories, photos: photos.data };
}

async function myJob(page: Page, actionId: string) {
  await page.goto(`/opgaver?job=${encodeURIComponent(actionId)}`);
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Syntetisk dokumentationsjob", exact: true }),
  });
  await expect(card).toBeVisible();
  return card;
}

async function switchAccountsWithPendingDrafts(
  page: Page,
  data: LocalFixture,
  queue: Locator,
  jobs: Locator,
) {
  const fieldPage = page.url();
  const context = page.context();
  const send = queue.getByRole("checkbox", { name: /^Send automatisk for mine gemte sager/ });
  const prepare = page.getByRole("button", { name: "Klargør sagen til offlinebrug", exact: true });
  const signOut = async () => {
    await page.getByRole("link", { name: "Dashboard og login", exact: true }).click();
    const response = page.waitForResponse(
      (r) =>
        r.url().startsWith(data.api.url + "/auth/v1/logout") && r.request().method() === "POST",
    );
    await page.getByTitle("Log ud", { exact: true }).click();
    expect((await response).ok()).toBe(true);
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
  };
  await send.uncheck();
  await expect(send).not.toBeChecked();
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await signOut();
  await login(page, data.manager, data.organization);
  await page.goto(fieldPage);
  await expect(prepare).toBeEnabled();
  await expect(queue).toHaveCount(0);
  await prepare.click();
  await expect(page.getByText(/^Sagen og programfilerne er gemt til feltbrug\./)).toBeVisible({
    timeout: 150_000,
  });
  const checkEmpty = async () => {
    await expect(queue.getByRole("heading", { name: /^Telefonens kø · 0 afventer/ })).toBeVisible();
    await expect(queue.getByRole("listitem")).toHaveCount(0);
    await expect(queue.getByRole("button", { name: "Hent original", exact: true })).toHaveCount(0);
    const selector = jobs.getByLabel("Jobkort i opgavepakken", { exact: true });
    await selector.selectOption(data.workflow.cardIds[0]);
    await expect(jobs.getByLabel(/Forhold på stedet.*nødvendigt/)).toHaveValue("");
    await selector.selectOption(data.workflow.cardIds[1]);
    await expect(jobs.getByLabel(/Antal.*nødvendigt/)).toHaveValue("");
    await expect(jobs.getByLabel(/Kontrolleret.*nødvendigt/)).toHaveValue("");
  };
  await checkEmpty();
  await context.setOffline(true);
  expect((await page.reload({ waitUntil: "domcontentloaded" }))?.fromServiceWorker()).toBe(true);
  await checkEmpty();
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await signOut();
  await login(page, data.field, data.organization, "Mine opgaver");
  await page.goto(fieldPage);
  await expect(prepare).toBeEnabled();
  await expect(queue).toHaveCount(0);
  // App logout signs out the actor's other sessions too. Make a fresh independent observer.
  const observer = await localActor(data, data.field);
  for (const [table, column] of [
    ["field_photo_uploads", "captured_action_id"],
    ["field_job_versions", "action_id"],
  ]) {
    const result = await observer
      .from(table)
      .select("id")
      .eq("project_id", data.workflow.projectId)
      .eq(column, data.workflow.actionId);
    if (result.error || result.data.length !== 0)
      throw new Error("A pending draft was transferred before its owner resumed.");
  }
  console.info(
    "workflow checkpoint: manager saw no employee drafts on the same phone online or offline",
  );
  return observer;
}

async function retryPhotoAfterLostReceipt(
  page: Page,
  photo: Locator,
  api: string,
  expectedHash: string,
  expectedBytes: number,
) {
  const context = page.context();
  const chunkSize = 6 * 1024 * 1024;
  expect(expectedBytes).toBeGreaterThan(chunkSize);
  expect(expectedBytes).toBeLessThan(2 * chunkSize);
  const tus = (url: URL) =>
    url.origin === api && url.pathname.startsWith("/storage/v1/upload/resumable/");
  let interrupted: string | undefined;
  let confirmedOffset = false;
  let resumed = false;
  const dropChunk = async (route: Route) => {
    const request = route.request();
    if (
      request.method() === "PATCH" &&
      !interrupted &&
      Number(request.headers()["upload-offset"]) === chunkSize
    ) {
      interrupted = request.url();
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  };
  const observeResume = (response: import("@playwright/test").Response) => {
    if (!interrupted || response.url() !== interrupted || !response.ok()) return;
    const method = response.request().method();
    const offset = Number(response.headers()["upload-offset"]);
    if (method === "HEAD" && offset === chunkSize) confirmedOffset = true;
    if (
      method === "PATCH" &&
      confirmedOffset &&
      offset === expectedBytes &&
      Number(response.request().headers()["upload-offset"]) === chunkSize
    )
      resumed = true;
  };
  const pattern = `${api}/rest/v1/rpc/finalize_field_photo_upload*`;
  let lostUploadId: string | undefined;
  const interrupt = async (route: Route) => {
    if (route.request().method() !== "POST" || lostUploadId) return route.continue();
    const response = await route.fetch();
    // The pre-upload probe can legitimately return P0002. Lose only the
    // successful response after the real server has received the original.
    if (!response.ok()) return route.fulfill({ response });
    lostUploadId = route.request().postDataJSON().p_upload_id;
    await route.abort("failed");
  };
  context.on("response", observeResume);
  await context.route(tus, dropChunk);
  await context.route(pattern, interrupt);
  try {
    // Reopening the case unlocks the original user's queue and restarts delivery.
    await page.getByRole("button", { name: "Klargør sagen til offlinebrug", exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
    await expect.poll(() => resumed, { timeout: 90_000 }).toBe(true);
    console.info(
      "workflow checkpoint: interrupted photo resumed from the confirmed six MiB offset",
    );
    await expect.poll(() => lostUploadId, { timeout: 90_000 }).toBeTruthy();
    const retry = photo.getByRole("button", { name: "Prøv samme registrering igen", exact: true });
    await expect(retry).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      photo.getByRole("button", { name: "Hent original", exact: true }).click(),
    ]);
    expect(
      createHash("sha256")
        .update(await readFile(await download.path()))
        .digest("hex"),
    ).toBe(expectedHash);
    await retry.click();
    return lostUploadId;
  } finally {
    await context.unroute(pattern, interrupt);
    await context.unroute(tus, dropChunk);
    context.off("response", observeResume);
  }
}

async function retryUsageAfterLostResponse(
  page: Page,
  table: string,
  panel: Locator,
  save: Locator,
  section: RegExp,
) {
  const pattern = `**/rest/v1/${table}*`;
  const writes: unknown[] = [];
  let firstId: string | undefined;
  let firstStatus: number | undefined;
  let recoveryBlocked = true;
  const intercept = async (route: Route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const payload = request.postDataJSON();
      writes.push(payload);
      if (writes.length === 1) {
        firstId = payload.id;
        const response = await route.fetch();
        firstStatus = response.status();
        await route.abort("failed");
        return;
      }
    } else if (
      recoveryBlocked &&
      firstId &&
      new URL(request.url()).searchParams.get("id") === `eq.${firstId}`
    ) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  };
  await page.route(pattern, intercept);
  try {
    await save.click();
    await expect(panel.getByText("Registreringen kunne ikke bekræftes. Prøv igen.")).toBeVisible();
    expect(firstStatus).toBe(201);
    const acceptReload = (dialog: Dialog) => dialog.accept();
    page.on("dialog", acceptReload);
    try {
      await page.reload();
    } finally {
      page.off("dialog", acceptReload);
    }
    await page.locator("summary").filter({ hasText: section }).click();
    await expect(panel.getByText(/^Registreringen er gemt på denne enhed/)).toBeVisible();
    recoveryBlocked = false;
    await save.click();
    await expect(save).toBeHidden();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  } finally {
    await page.unroute(pattern, intercept);
  }
}

test("employee corrects a returned job from the map and a separate manager approves its report", async ({
  page,
  browser,
}) => {
  test.setTimeout(360_000);
  const data = await fixture();
  const workDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(
    new Date(),
  );
  const { actionId, projectId, cardIds } = data.workflow;
  const tile = syntheticPhoto();
  const photo = await syntheticFieldJpeg("overview");
  const secondPhoto = await syntheticFieldJpeg("correction");
  const secondSha256 = createHash("sha256").update(secondPhoto).digest("hex");
  const sha256 = createHash("sha256").update(photo).digest("hex");
  expect(secondSha256).not.toBe(sha256);
  let worker = await localActor(data, data.field);
  const initialOtherJobs = await otherJobs(worker, data);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("https://*.tile.openstreetmap.org/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: tile }),
  );
  await login(page, data.field, data.organization, "Mine opgaver");
  await page.getByRole("button", { name: "Kort", exact: true }).click();
  const map = page.getByRole("region", { name: "Kort over mine opgaver", exact: true });
  await expect(map).toContainText("2 af 2 indlæste opgaver har kortposition");
  await expect(map).not.toContainText("Syntetisk opgave A");
  await map
    .getByRole("button", { name: "Åbn opgave: Syntetisk jobstart", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Syntetisk jobstart", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "← Tilbage til opgavekortet", exact: true }).click();
  await expect(map).toContainText("2 af 2 indlæste opgaver har kortposition");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await mkdir("tmp/planning-e2e/screens", { recursive: true });
  await page.screenshot({ path: "tmp/planning-e2e/screens/employee-map.png", fullPage: false });
  await map
    .getByRole("button", { name: "Åbn opgave: Syntetisk dokumentationsjob", exact: true })
    .click();
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Syntetisk dokumentationsjob", exact: true }),
  });
  try {
    await expect(map).toBeHidden();
    await expect(card).toBeVisible();
  } catch (failure) {
    // This suite uses only the disposable synthetic account. Keep screenshots private,
    // while reporting enough application state to distinguish a runtime error from a locator.
    throw new Error(
      JSON.stringify({
        step: "map-marker-to-job",
        pageErrors: errors,
        mapVisible: await map.isVisible(),
        headings: await page.getByRole("heading").allTextContents(),
        alerts: await page.getByRole("alert").allTextContents(),
      }),
      { cause: failure },
    );
  }
  expect(errors).toEqual([]);
  const customerContext = card.getByRole("region", { name: "Kunde og sagsreference", exact: true });
  await expect(customerContext).toContainText("Fiktiv feltkontakt");
  await expect(customerContext).toContainText("FIKTIV-FELT-REF");
  await expect(customerContext).not.toContainText("Fiktiv faktureringsadresse");
  await expect(customerContext.getByRole("button")).toHaveCount(0);
  await expect(
    card.getByRole("link", { name: /Vejvisning til Syntetisk arbejdssted 2/ }),
  ).toHaveAttribute("href", /destination=56\.11.*9\.41/);
  await card.getByRole("button", { name: "Gå til status og logbog", exact: true }).click();
  let status = card.getByRole("region", { name: "Operationel status og logbog", exact: true });
  await status.getByRole("button", { name: "Registrer start", exact: true }).click();
  await status.getByRole("button", { name: "Indsæt tidspunkt nu", exact: true }).click();
  await expect(status.getByLabel("Kilde til starttidspunkt", { exact: true })).not.toHaveValue("");
  await status.getByRole("button", { name: "Gem statusversion", exact: true }).click();
  await expect(status).toContainText("Status: Påbegyndt · version 4");
  console.info("workflow checkpoint: map, keyboard, pointer and server start passed");

  await card.getByRole("link", { name: "Fotos og jobkort på opgaven", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/felt\\?.*task=${actionId}`));
  await page.getByRole("button", { name: "Klargør sagen til offlinebrug", exact: true }).click();
  await expect(page.getByText(/^Sagen og programfilerne er gemt til feltbrug\./)).toBeVisible({
    timeout: 150_000,
  });
  // The SPA can enter /felt from an uncontrolled /opgaver document. Its
  // registration must be active before going offline, even on first use.
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration(location.href);
    return (
      registration?.active?.state === "activated" &&
      new URL(registration.scope).pathname === "/felt" &&
      new URL(registration.active.scriptURL).pathname === "/field-sw.js"
    );
  });
  const photos = page.getByRole("region", { name: "Feltfotos på telefonen", exact: true });
  const jobs = page.getByRole("region", { name: "Jobkort på telefonen", exact: true });
  await page.context().setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(photos.getByRole("radio", { name: /Opgaven:/ })).toBeChecked();
  await expect(photos.getByLabel("Tag originalfoto til feltkøen", { exact: true })).toBeEnabled();
  await photos
    .getByLabel("Tag originalfoto til feltkøen", { exact: true })
    .setInputFiles({ name: "syntetisk-arbejdsfoto.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(photos.getByRole("status")).toContainText("1 af 1 originaler er gemt på telefonen.");
  console.info("workflow checkpoint: original photo saved locally");
  const selector = jobs.getByLabel("Jobkort i opgavepakken", { exact: true });
  await selector.selectOption(cardIds[0]);
  await jobs
    .getByLabel(/Forhold på stedet.*nødvendigt/)
    .fill("Syntetisk registrering af arbejdsstedets forhold");
  await jobs.getByRole("combobox", { name: /^Status/ }).selectOption("recorded");
  await jobs
    .getByLabel("Begrundelse for registreringen", { exact: true })
    .fill("Syntetisk stedkontrol med originalfoto");
  await jobs.getByRole("button", { name: "Gem registrering på telefonen", exact: true }).click();
  await selector.selectOption(cardIds[1]);
  await jobs.getByLabel(/Antal.*nødvendigt/).fill("0");
  await jobs.getByLabel(/Kontrolleret.*nødvendigt/).selectOption("false");
  await jobs.getByRole("combobox", { name: /^Status/ }).selectOption("recorded");
  await jobs
    .getByLabel("Begrundelse for registreringen", { exact: true })
    .fill("Syntetisk afslutningskontrol med nul og falsk");
  await jobs.getByRole("button", { name: "Gem registrering på telefonen", exact: true }).click();

  const [offlinePhotos, offlineCards] = await Promise.all([
    worker
      .from("field_photo_uploads")
      .select("id")
      .eq("project_id", projectId)
      .eq("captured_action_id", actionId),
    worker
      .from("field_job_versions")
      .select("id")
      .eq("project_id", projectId)
      .eq("action_id", actionId),
  ]);
  expect(offlinePhotos.error).toBeNull();
  expect(offlineCards.error).toBeNull();
  expect(offlinePhotos.data).toHaveLength(0);
  expect(offlineCards.data).toHaveLength(0);

  const queue = page.getByRole("region", { name: "Telefonens feltkø", exact: true });
  const pending = queue.getByRole("heading", { name: /^Telefonens kø · 3 afventer/ });
  await expect(pending).toBeVisible();
  const reopened = await page.reload({ waitUntil: "domcontentloaded" });
  expect(reopened?.fromServiceWorker()).toBe(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(pending).toBeVisible();
  await expect(jobs.getByRole("combobox", { name: /^Opgave/ })).toHaveValue(actionId);
  await expect(photos.getByRole("radio", { name: /Opgaven:/ })).toBeChecked();
  const queuedPhoto = queue.getByRole("listitem").filter({ hasText: "syntetisk-arbejdsfoto" });
  await expect(queuedPhoto).toHaveCount(1);
  await expect(
    queuedPhoto.getByRole("button", { name: "Hent original", exact: true }),
  ).toBeVisible();
  await selector.selectOption(cardIds[0]);
  await expect(jobs.getByLabel(/Forhold på stedet.*nødvendigt/)).toHaveValue(
    "Syntetisk registrering af arbejdsstedets forhold",
  );
  await selector.selectOption(cardIds[1]);
  await expect(jobs.getByLabel(/Antal.*nødvendigt/)).toHaveValue("0");
  await expect(jobs.getByLabel(/Kontrolleret.*nødvendigt/)).toHaveValue("false");
  console.info("workflow checkpoint: offline reload restored the job, original and both cards");

  await worker.auth.signOut({ scope: "local" });
  worker = await switchAccountsWithPendingDrafts(page, data, queue, jobs);
  const lostUploadId = await retryPhotoAfterLostReceipt(
    page,
    queuedPhoto,
    data.api.url,
    sha256,
    photo.length,
  );

  await expect
    .poll(
      async () => {
        const response = await worker
          .from("field_photo_uploads")
          .select("id,received_at")
          .eq("project_id", projectId)
          .eq("captured_action_id", actionId);
        if (response.error) throw new Error("Synthetic original lookup failed.");
        return response.data.filter((row) => row.received_at !== null).length;
      },
      { timeout: 90_000 },
    )
    .toBe(1);
  const uploaded = await worker
    .from("field_photo_uploads")
    .select("id,storage_path")
    .eq("project_id", projectId)
    .eq("captured_action_id", actionId)
    .single();
  if (uploaded.error) throw new Error("Synthetic original identity missing.");
  const uploadId = uploaded.data.id;
  if (uploadId !== lostUploadId)
    throw new Error("Photo retry changed the synthetic upload identity.");
  await expect
    .poll(
      async () => {
        const response = await worker
          .from("field_photo_receipts")
          .select("status,sha256")
          .eq("upload_id", uploadId)
          .maybeSingle();
        if (response.error) throw new Error("Synthetic original receipt unavailable.");
        return response.data;
      },
      { timeout: 90_000 },
    )
    .toMatchObject({ status: "verified", sha256 });
  await verifyPrivateOriginal(data, worker, uploaded.data, sha256);
  await expect
    .poll(async () => {
      const result = await worker
        .from("field_job_versions")
        .select("id")
        .eq("project_id", projectId)
        .eq("action_id", actionId);
      if (result.error) throw new Error("Synthetic job cards unavailable.");
      return result.data.length;
    })
    .toBe(2);
  const records = await worker
    .from("field_job_versions")
    .select("id,values")
    .eq("project_id", projectId)
    .eq("action_id", actionId);
  if (records.error) throw new Error("Synthetic job card identities unavailable.");
  expect(records.data.some((row) => row.values.count === 0 && row.values.checked === false)).toBe(
    true,
  );
  await expect(queue.getByRole("heading", { name: /^Telefonens kø · 0 afventer/ })).toBeVisible();
  await expect(queuedPhoto).toBeVisible();
  await expect(queuedPhoto.getByRole("button", { name: "Hent original", exact: true })).toHaveCount(
    0,
  );
  console.info("workflow checkpoint: lost photo receipt recovered with one verified upload");

  let task = await myJob(page, actionId);
  await task
    .locator("summary")
    .filter({ hasText: /^Dokumentation$/ })
    .click();
  // The original opens with noopener; observe the new tab at context level.
  const originalPopup = page.context().waitForEvent("page");
  await task.getByRole("button", { name: /^Åbn optaget original:/ }).click();
  const original = await originalPopup;
  await original.waitForURL(
    (url) => url.origin === data.api.url && url.pathname.startsWith("/storage/v1/object/sign/"),
  );
  const downloadedOriginal = new Uint8Array(
    await (await fetch(original.url(), { redirect: "error" })).arrayBuffer(),
  );
  expect(createHash("sha256").update(downloadedOriginal).digest("hex")).toBe(sha256);
  await original.close();
  await task
    .locator("summary")
    .filter({ hasText: /^Registrér arbejdstid$/ })
    .click();
  const time = task.getByRole("region", { name: "Mine registrerede timer", exact: true });
  await time.getByLabel("Dato for arbejdet", { exact: true }).fill(workDate);
  await time.getByRole("button", { name: "Registrér tid", exact: true }).click();
  await time.getByLabel("Arbejdstid i minutter inkl. pause", { exact: true }).fill("60");
  await time.getByLabel("Pause i minutter", { exact: true }).fill("15");
  await expect(time.getByText("Efter pause · 45 min.", { exact: true })).toBeVisible();
  await retryUsageAfterLostResponse(
    page,
    "work_order_time_versions",
    time,
    time.getByRole("button", { name: "Gem tid", exact: true }),
    /^Registrér arbejdstid$/,
  );
  await expect(time).toContainText("45 min. · Version 1");
  await expect(time).toContainText("Fratrukket pause på 15 min.");
  await expect(time).toContainText("Afventer godkendelse");
  await task
    .locator("summary")
    .filter({ hasText: /^Registrér materialeforbrug$/ })
    .click();
  const materials = task.getByRole("region", { name: "Materialeforbrug", exact: true });
  await materials.getByRole("button", { name: "Registrér materiale", exact: true }).click();
  await materials.getByLabel("Materiale", { exact: true }).fill("Syntetiske markeringspæle");
  await materials.getByLabel("Mængde", { exact: true }).fill("2");
  await retryUsageAfterLostResponse(
    page,
    "work_order_material_versions",
    materials,
    materials.getByRole("button", { name: "Gem materiale", exact: true }),
    /^Registrér materialeforbrug$/,
  );
  await expect(materials).toContainText("Syntetiske markeringspæle");
  await expect(
    materials.getByRole("button", { name: "Registrér materiale", exact: true }),
  ).toBeVisible();
  for (const table of ["work_order_time_versions", "work_order_material_versions"]) {
    const saved = await worker
      .from(table)
      .select("id")
      .eq("project_id", projectId)
      .eq("action_id", actionId);
    expect(saved.error).toBeNull();
    expect(saved.data).toHaveLength(1);
  }

  await task.getByRole("link", { name: "Registrér udført arbejde", exact: true }).click();
  const execution = page.getByRole("region", { name: "Faktisk udførelse", exact: true });
  await execution.getByRole("button", { name: "Åbn udførelsesregistrering", exact: true }).click();
  await execution.getByRole("combobox", { name: /^Registreringstype/ }).selectOption("synthetic");
  await execution.getByRole("combobox", { name: /^Status/ }).selectOption("performed");
  await execution.getByRole("combobox", { name: /^Indsats/ }).selectOption("other");
  await execution.getByLabel("Faktisk startdato", { exact: true }).fill(workDate);
  await execution
    .getByLabel("Faktisk metode – tomt felt betyder uafklaret", { exact: true })
    .fill("Syntetisk softwareprøve");
  await execution
    .getByLabel("Udført delstrækning og stedreference", { exact: true })
    .fill("Syntetisk arbejdssted 2");
  await execution
    .getByLabel("Arbejdslog, feltregistrering eller anden udførelseskilde", { exact: true })
    .fill("Syntetiske jobkort og originalfoto");
  await execution
    .getByRole("combobox", { name: /^Faktisk undersøgelsesdækning/ })
    .selectOption("limited");
  await execution
    .getByLabel("Faktisk dækning, metode og begrænsninger", { exact: true })
    .fill("Softwareprøve med fiktive data; ingen faktisk naturindsats");
  await execution.getByRole("button", { name: "Gem udførelsesversion", exact: true }).click();
  await expect(execution.getByText(/^Udførelsesregistrering gemt som version 1\./)).toBeVisible();
  const bound = await worker
    .from("work_order_execution_bindings")
    .select("workspace_entry_id")
    .eq("project_id", projectId)
    .eq("action_id", actionId)
    .single();
  if (bound.error) throw new Error("Synthetic execution binding missing.");
  task = await myJob(page, actionId);
  const visits = task.getByRole("region", { name: "Besøgsstatus", exact: true });
  await visits.getByRole("button", { name: "Registrér besøg", exact: true }).click();
  await visits.getByRole("combobox").selectOption("visited");
  await visits.getByRole("button", { name: "Gem besøg", exact: true }).click();
  await expect(visits).toContainText("Gennemført · Version 1");
  await task
    .locator("summary")
    .filter({ hasText: /^Dokumentation$/ })
    .click();
  const evidence = task.getByRole("region", { name: "Opgavens dokumentation", exact: true });
  for (const record of records.data) {
    await evidence.getByRole("button", { name: /^Knyt til registrering:/ }).click();
    await evidence
      .getByRole("combobox", { name: /^Gemt feltregistrering/ })
      .selectOption(record.id);
    await expect(evidence.getByRole("combobox", { name: /^Verificeret originalfoto/ })).toHaveValue(
      uploadId,
    );
    await evidence
      .getByRole("combobox", { name: /^Udført arbejde/ })
      .selectOption(bound.data.workspace_entry_id);
    await evidence
      .getByLabel("Begrundelse", { exact: true })
      .fill("Syntetisk registrering underbygget af originalfoto og udførelse");
    await evidence.getByRole("button", { name: "Gem dokumentation", exact: true }).click();
    await expect(evidence.getByRole("heading", { name: "Ny kobling", exact: true })).toHaveCount(0);
  }
  await task.getByRole("button", { name: "Gå til status og logbog", exact: true }).click();
  status = task.getByRole("region", { name: "Operationel status og logbog", exact: true });
  await status.getByRole("button", { name: "Bekræft udført", exact: true }).click();
  await status.getByRole("button", { name: "Gem statusversion", exact: true }).click();
  await expect(status).toContainText("Status: Udført · version 5");
  await task.getByRole("button", { name: "Gå til aflevering", exact: true }).click();
  await task
    .getByLabel("Bemærkning til afleveringen", { exact: true })
    .fill("Syntetisk prøve med to jobkort og originaldokumentation");
  await task.getByRole("button", { name: "Gem afleveringsversion", exact: true }).click();
  await expect(
    task.getByRole("heading", { name: "Afleveringsversion 1", exact: true }),
  ).toBeVisible();
  await task.getByRole("button", { name: "Aflevér til gennemgang", exact: true }).click();
  await task
    .getByLabel("Begrundelse for afleveringshandlingen", { exact: true })
    .fill("Syntetisk afleveringsgrundlag klar til uafhængig gennemgang");
  await task.getByRole("button", { name: "Gem afleveringshandling", exact: true }).click();
  await expect(task).toContainText("Afleveret");
  await expect(
    task.getByRole("button", { name: "Godkend denne aflevering", exact: true }),
  ).toHaveCount(0);

  await checkSelfReview(worker, data);
  const leaderContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const leader = await leaderContext.newPage();
    leader.on("pageerror", (error) => errors.push(error.message));
    await login(leader, data.manager, data.organization);
    const submitted = leader.getByRole("button", { name: /Til gennemgang$/ });
    await expect(submitted).toHaveAccessibleName(/^1\s+Til gennemgang$/);
    await submitted.click();
    const review = leader.getByRole("link", { name: "Syntetisk dokumentationsjob", exact: true });
    await review.click();
    await expect(leader).toHaveURL(
      (url) =>
        url.pathname === `/app/projects/${projectId}` &&
        url.searchParams.get("tab") === "handlinger" &&
        url.searchParams.get("task") === actionId &&
        url.searchParams.get("work") === "submission",
    );
    const returnReason =
      "Tilføj et særskilt originalfoto fra stedkontrollen, så begge jobkort er dokumenteret.";
    const correctedEvidence =
      "Det nye originalfoto dokumenterer den syntetiske stedkontrol i jobkortet.";
    const manager = await localActor(data, data.manager);
    try {
      const received = await manager.storage
        .from("project-media")
        .download(uploaded.data.storage_path);
      if (received.error) throw new Error("Manager could not review the submitted original.");
      expect(
        createHash("sha256")
          .update(new Uint8Array(await received.data.arrayBuffer()))
          .digest("hex"),
      ).toBe(sha256);
    } finally {
      await manager.auth.signOut({ scope: "local" });
    }
    await leader.getByRole("button", { name: "Returnér med mangler", exact: true }).click();
    await leader
      .getByLabel("Gennemgået omfang, resultat og eventuelle mangler", { exact: true })
      .fill(returnReason);
    await leader.getByRole("button", { name: "Gem afleveringshandling", exact: true }).click();
    await expect(leader.getByText(`Begrundelse: ${returnReason}`, { exact: true })).toBeVisible();
    await expect(
      leader.getByRole("button", { name: "Godkend denne aflevering", exact: true }),
    ).toHaveCount(0);
    await leader
      .getByRole("navigation", { name: "Hovedmenu" })
      .getByRole("link", { name: "I dag", exact: true })
      .click();
    await expect(leader.getByRole("combobox", { name: "Jobstatus", exact: true })).toHaveValue(
      "submitted",
    );
    await expect(submitted).toHaveAccessibleName(/^0\s+Til gennemgang$/);
    await expect(review).toHaveCount(0);
    await expect(
      leader.getByRole("status").filter({ hasText: /vises ikke med det valgte filter/ }),
    ).toBeVisible();

    task = await myJob(page, actionId);
    await task.getByRole("button", { name: "Gå til aflevering", exact: true }).click();
    await expect(task.getByText(`Begrundelse: ${returnReason}`, { exact: true })).toBeVisible();
    await task.getByRole("button", { name: "Genåbn til rettelse", exact: true }).click();
    await task
      .getByLabel("Begrundelse for afleveringshandlingen", { exact: true })
      .fill("Tilføjer en ny original til stedkontrollen og bevarer den første aflevering.");
    await task.getByRole("button", { name: "Gem afleveringshandling", exact: true }).click();
    await expect(
      task.getByRole("heading", { name: "Ret den genåbnede aflevering", exact: true }),
    ).toBeVisible();
    await task.getByRole("link", { name: "Fotos og jobkort på opgaven", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/felt\\?.*task=${actionId}`));
    await page.getByRole("button", { name: "Opdater sagen til offlinebrug", exact: true }).click();
    await expect(page.getByText(/^Sagen og programfilerne er gemt til feltbrug\./)).toBeVisible({
      timeout: 150_000,
    });
    await expect(photos.getByRole("radio", { name: /Opgaven:/ })).toBeChecked();
    const input = photos.getByLabel("Tag originalfoto til feltkøen", { exact: true });
    await expect(input).toBeEnabled();
    await input.setInputFiles({
      name: "syntetisk-rettelse.jpg",
      mimeType: "image/jpeg",
      buffer: secondPhoto,
    });
    await expect(photos.getByRole("status")).toContainText(
      "1 af 1 originaler er gemt på telefonen.",
    );
    await expect(queue.getByRole("listitem").filter({ hasText: "syntetisk-rettelse" })).toHaveCount(
      1,
    );
    await expect(queue.getByRole("heading", { name: /^Telefonens kø · 0 afventer/ })).toBeVisible({
      timeout: 90_000,
    });
    const afterCorrection = await worker
      .from("field_photo_uploads")
      .select("id,storage_path,received_at,payload")
      .eq("project_id", projectId)
      .eq("captured_action_id", actionId);
    if (
      afterCorrection.error ||
      afterCorrection.data.length !== 2 ||
      !afterCorrection.data.every((row) => row.received_at)
    )
      throw new Error("Two completed synthetic originals required.");
    const second = afterCorrection.data.find((row) => row.id !== uploadId);
    if (!second || second.payload.sha256 !== secondSha256)
      throw new Error("Corrected synthetic original is missing.");
    const secondUploadId = second.id;
    const receipts = await worker
      .from("field_photo_receipts")
      .select("upload_id,sha256,status")
      .in("upload_id", [uploadId, secondUploadId]);
    expect(receipts.error).toBeNull();
    expect(receipts.data).toHaveLength(2);
    expect(receipts.data).toEqual(
      expect.arrayContaining([
        { upload_id: uploadId, sha256, status: "verified" },
        { upload_id: secondUploadId, sha256: secondSha256, status: "verified" },
      ]),
    );
    await verifyPrivateOriginal(data, worker, second, secondSha256);
    console.info("workflow checkpoint: corrected job has exactly two distinct verified originals");
    task = await myJob(page, actionId);
    const documentation = task.locator("summary").filter({ hasText: /^Dokumentation$/ });
    if (!(await documentation.evaluate((summary) => summary.closest("details")?.open))) {
      await documentation.click();
    }
    const correction = task.getByRole("region", { name: "Opgavens dokumentation", exact: true });
    const originalSite = correction.getByRole("article").filter({
      has: page.getByRole("heading", {
        name: "Syntetisk stedkontrol · kobling version 1",
        exact: true,
      }),
    });
    await originalSite.getByRole("button", { name: "Ret kobling", exact: true }).click();
    const siteRecord = records.data.find((row) => row.values.condition);
    if (!siteRecord) throw new Error("Synthetic site observation unavailable.");
    await expect(correction.getByRole("combobox", { name: /^Gemt feltregistrering/ })).toHaveValue(
      siteRecord.id,
    );
    await correction
      .getByRole("combobox", { name: /^Verificeret originalfoto/ })
      .selectOption(secondUploadId);
    await correction.getByLabel("Begrundelse", { exact: true }).fill(correctedEvidence);
    await correction.getByRole("button", { name: "Gem dokumentation", exact: true }).click();
    await expect(correction.getByText(correctedEvidence, { exact: true })).toBeVisible();
    await expect(
      correction.getByRole("heading", {
        name: "Syntetisk stedkontrol · kobling version 2",
        exact: true,
      }),
    ).toBeVisible();
    await expect(originalSite).toBeVisible();
    await expect(
      originalSite.getByRole("button", { name: "Ret kobling", exact: true }),
    ).toHaveCount(0);
    await task.getByRole("button", { name: "Gå til status og logbog", exact: true }).click();
    status = task.getByRole("region", { name: "Operationel status og logbog", exact: true });
    await status.getByRole("button", { name: "Bekræft udført", exact: true }).click();
    await status.getByRole("button", { name: "Gem statusversion", exact: true }).click();
    await expect(status).toContainText("Status: Udført · version 9");
    const correctedBasis = await worker.rpc("get_work_order_submission_context", {
      p_action_id: actionId,
      p_organization_id: data.workflow.organizationId,
      p_project_id: projectId,
    });
    expect(correctedBasis.error).toBeNull();
    expect(correctedBasis.data).toMatchObject({ can_prepare: true, gaps: [], latest_version: 1 });
    await task.getByRole("button", { name: "Gå til aflevering", exact: true }).click();
    await task
      .getByLabel("Bemærkning til afleveringen", { exact: true })
      .fill("Syntetisk rettelse med præciseret dokumentation af stedkontrollen.");
    await task.getByRole("button", { name: "Gem afleveringsversion", exact: true }).click();
    await expect(
      task.getByRole("heading", { name: "Afleveringsversion 2", exact: true }),
    ).toBeVisible();
    await task.getByRole("button", { name: "Aflevér til gennemgang", exact: true }).click();
    await task
      .getByLabel("Begrundelse for afleveringshandlingen", { exact: true })
      .fill("Det rettede afleveringsgrundlag er klar til ny gennemgang.");
    await task.getByRole("button", { name: "Gem afleveringshandling", exact: true }).click();
    await expect(task).toContainText("Afleveret");

    await leader.reload();
    await expect(submitted).toHaveAccessibleName(/^1\s+Til gennemgang$/);
    await expect(submitted).toHaveAttribute("aria-pressed", "true");
    await review.click();
    await expect(leader).toHaveURL(
      (url) =>
        url.searchParams.get("task") === actionId && url.searchParams.get("work") === "submission",
    );
    await leader.reload();
    await leader.getByRole("button", { name: "Godkend denne aflevering", exact: true }).click();
    await expect(
      leader.getByText("Godkend denne aflevering · afleveringsversion 2", { exact: true }),
    ).toBeVisible();
    await leader
      .getByLabel("Gennemgået omfang, resultat og eventuelle mangler", { exact: true })
      .fill(
        "Teknisk gennemgang af syntetiske data, originalhash og afleveringsversion; ingen faglig naturgodkendelse",
      );
    await leader.getByRole("button", { name: "Gem afleveringshandling", exact: true }).click();
    await expect
      .poll(async () => {
        const result = await worker.rpc("get_work_order_review_context", {
          p_action_id: actionId,
          p_project_id: projectId,
          p_organization_id: data.workflow.organizationId,
        });
        if (result.error) throw new Error("Synthetic review status unavailable.");
        return {
          status: result.data.state?.status,
          version: result.data.state?.version,
          actor: result.data.state?.created_by,
        };
      })
      .toEqual({ status: "approved", version: 11, actor: data.manager.id });
    await leader.reload();
    await leader
      .getByRole("button", { name: "Klargør rapportkladde for afleveringsversion 2", exact: true })
      .click();
    await leader.getByRole("link", { name: "Åbn den gemte rapport", exact: true }).click();
    await expect(leader).toHaveURL(/\/app\/reports\/preview\?/);
    await expect(
      leader.getByRole("status", { name: "Udførelsens datagrundlag", exact: true }),
    ).toContainText("Syntetiske prøvedata");
    const download = leader.waitForEvent("download");
    await leader.getByRole("button", { name: "PDF", exact: true }).click();
    const pdf = await download;
    const file = await pdf.path();
    if (!file) throw new Error("Synthetic report PDF was not downloaded.");
    const zipReady = leader.waitForEvent("download");
    await leader
      .getByRole("button", { name: "Hent ZIP med verificerede originalfotos", exact: true })
      .click();
    const zip = await zipReady;
    const zipPath = await zip.path();
    if (!zipPath) throw new Error("Synthetic originals ZIP was not downloaded.");
    await checkWorkflowReport({
      worker,
      data,
      uploadId,
      sha256,
      secondUploadId,
      secondSha256,
      recordIds: records.data.map((row) => row.id),
      correctedEvidence,
      pdf: await readFile(file),
      files: readZip(await readFile(zipPath)),
    });
    console.info("workflow checkpoint: approval, PDF and all ZIP entries match submission two");
    await mkdir("tmp/planning-e2e/screens", { recursive: true });
    await leader.screenshot({
      path: "tmp/planning-e2e/screens/workflow-report.png",
      fullPage: false,
    });
  } finally {
    await leaderContext.close();
  }
  await page.reload();
  await expect(page.getByRole("article")).toContainText("Godkendt");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(errors).toEqual([]);
  if (!isDeepStrictEqual(initialOtherJobs, await otherJobs(worker, data)))
    throw new Error("Another synthetic job or its history changed during the workflow.");
  console.info("workflow checkpoint: other jobs and version histories unchanged");
  await worker.auth.signOut({ scope: "local" });
});
