import { expect, test, type Page } from "@playwright/test";
import { fixture, login, type FixtureActor } from "./disposable-local-fixture";
import { syntheticPhoto, syntheticGeotaggedUpload } from "./synthetic-photo";
import {
  restrictPilotRequests,
  verifyHostedPilotBuild,
  readHostedNaturePilot,
} from "./nature-pilot-hosted-fixture";

async function interruptPartwayThroughUpload(page: Page, title: string) {
  const chunkBytes = 6 * 1024 * 1024;
  const isTus = (url: URL) => url.pathname.includes("/storage/v1/upload/resumable");
  let interrupted = false;
  let originalSession = "";
  let resumedAt = 0;
  await page.context().route(isTus, async (route) => {
    const request = route.request();
    const offset = Number(request.headers()["upload-offset"]);
    if (request.method() !== "PATCH" || offset !== chunkBytes) return route.fallback();
    if (originalSession) {
      if (request.url() === originalSession) resumedAt = offset;
      return route.fallback();
    }
    // The client has received the server offset for the first 6 MiB. Drop the
    // next request and keep this browser offline until it has reopened its draft.
    originalSession = request.url();
    await page.context().setOffline(true);
    await route.abort("internetdisconnected").catch(() => undefined);
    interrupted = true;
  });
  try {
    await page.context().setOffline(false);
    await expect
      .poll(() => interrupted, {
        timeout: 60_000,
        message: "Storage kvitterede for første uploadblok før netafbrydelsen",
      })
      .toBe(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "Fotokladder på telefonen" })).toContainText(
      title,
    );
    await page.context().setOffline(false);
    await expect
      .poll(() => resumedAt, {
        timeout: 60_000,
        message: "Telefonen genoptog samme TUS-session ved næste blok",
      })
      .toBe(chunkBytes);
    console.log("QA: samme Storage-upload genoptaget efter genåbning ved byte", resumedAt);
  } finally {
    await page.context().setOffline(false);
    await page.context().unroute(isTus);
  }
}

async function signIntoJob(page: Page, account: FixtureActor, next: string) {
  await page.goto("/login?next=" + encodeURIComponent(next));
  await page.getByLabel("E-mail", { exact: true }).fill(account.email);
  await page.getByLabel("Adgangskode", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Log ind", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === next);
}
async function addPhoto(page: Page, title: string, offline = false) {
  const entry = page
    .getByRole("figure")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  const checkOriginal = async () => {
    await expect(entry).toContainText(
      offline ? "Billedets GPS: 56.10083, 9.40083" : "Billedet har ingen GPS-oplysninger.",
    );
    await expect(entry).toContainText("Observationssted: 56.10000, 9.40000");
    await expect(entry.getByRole("img", { name: title })).toBeVisible();
  };
  const gallery = page.getByRole("region", { name: "Fælles fotolog" });
  await expect(
    gallery
      .getByRole("figure")
      .first()
      .or(gallery.getByText("Der er endnu ingen synlige, verificerede billeder.")),
  ).toBeVisible();
  // Recover a QA run interrupted after a confirmed upload without duplicating its original.
  if (await entry.count()) {
    await checkOriginal();
    return;
  }
  const image = offline
    ? {
        name: "syntetisk-geotagget-feltfoto.jpg",
        mimeType: "image/jpeg",
        buffer: await syntheticGeotaggedUpload(),
      }
    : { name: "syntetisk-feltfoto.png", mimeType: "image/png", buffer: syntheticPhoto() };
  await page.getByLabel("Tag eller vælg billede").setInputFiles(image);
  await page.getByLabel("Hvad viser billedet?").fill(title);
  await page.getByLabel("Bemærkning").fill("Syntetisk fotoprøve fra kontrolpunktet.");
  await page.getByRole("button", { name: "Brug telefonens position som observationssted" }).click();
  await expect(
    page.getByText("Observationssted: 56.10000, 9.40000", { exact: true }),
  ).toBeVisible();
  if (offline) {
    await page.waitForFunction(
      async () =>
        (await navigator.serviceWorker.getRegistration("/opgaver"))?.active?.state === "activated",
      undefined,
      { timeout: 125_000 },
    );
    console.log(
      "QA offlineklargøring",
      await page.evaluate(() => ({ controlled: !!navigator.serviceWorker.controller })),
    );
    await page.context().setOffline(true);
  }
  try {
    await page.getByRole("button", { name: "Gem foto på opgaven" }).click();
    if (offline) {
      const saved = page
        .getByRole("region", { name: "Fotokladder på telefonen" })
        .getByText(title, { exact: true });
      const formError = page.locator("form").getByRole("alert");
      await expect(saved.or(formError)).toBeVisible();
      if (await formError.isVisible())
        throw new Error(
          "Offlinegemning af originalen: " +
            (await formError.innerText()).replace(
              /https?:\/\/[^\s]+/g,
              (url) => new URL(url).pathname,
            ),
        );
      await expect(entry).toHaveCount(0);
      await expect(
        page.getByText("Opgaven kan genåbnes uden net på denne telefon.", { exact: true }),
      ).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("region", { name: "Fotokladder på telefonen" })).toContainText(
        title,
      );
      await interruptPartwayThroughUpload(page, title);
    }
  } finally {
    if (offline) await page.context().setOffline(false);
  }
  try {
    await expect(entry).toBeVisible({ timeout: 45_000 });
  } catch (error) {
    const feedback = (
      await page
        .locator('[role="alert"], [role="status"], [aria-label="Fotokladder på telefonen"]')
        .allTextContents()
    )
      .join(" ")
      .replace(/https?:\/\/\S+/g, "[link]")
      .slice(0, 600);
    throw new Error("Fotojournalen kunne ikke bekræfte originalen. " + feedback, { cause: error });
  }
  await checkOriginal();
}

test("naturtilsyn forbinder driftslederens ugeplan, mobil registrering og eksterne fotobidrag", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const hosted = test.info().config.configFile.endsWith("playwright.nature-pilot.config.ts");
  const { naturePilot: pilot } = hosted ? readHostedNaturePilot() : await fixture();
  const restrictBackend = async (target: Page) => {
    if (hosted) await restrictPilotRequests(target, new URL(baseURL!).origin);
    target.on("response", (response) => {
      if (response.status() < 400) return;
      const path = new URL(response.url()).pathname;
      const rpc = path.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
      console.log("QA HTTP", response.status(), rpc ?? path.split("/").slice(1, 3).join("/"));
    });
  };
  await restrictBackend(page);
  if (hosted) await verifyHostedPilotBuild(page, new URL(baseURL!).origin);
  const { users } = pilot;
  const title = "Under arbejdet · tilsyn ved vandløbet";
  await login(page, users.manager, pilot.organization);
  await page.getByRole("link", { name: /^Planlæg arbejde/ }).click();
  await page.getByLabel("Dato i ugen", { exact: true }).fill(pilot.day);
  const day = page.getByRole("region", { name: "Plan for " + pilot.day, exact: true });
  await expect(day).toContainText("Før arbejdet");
  await expect(day).toContainText("Efter arbejdet");
  await day
    .getByRole("button", {
      name: `Flyt besøg eller skift udfører for ${title} i ${pilot.projectName}`,
    })
    .click();
  const dialog = page.getByRole("dialog");
  const chooser = dialog.getByRole("combobox", { name: "Udfører", exact: true });
  const previous = await chooser.inputValue();
  if (hosted) {
    await expect(
      chooser.getByRole("option", { name: "Vandløbsmedarbejder A", exact: true }),
    ).toBeAttached();
    await expect(
      chooser.getByRole("option", { name: "Vandløbsmedarbejder B", exact: true }),
    ).toBeAttached();
    console.log("QA: begge udførere har læselige navne i lederens personvælger.");
  }
  await chooser.selectOption(users.fieldA.id);
  await dialog.getByLabel("Fra klokken").fill("09:30");
  await expect(dialog).toContainText("Sammenfald i klokkeslæt");
  await expect(dialog).toContainText("Før arbejdet");
  await dialog.getByLabel("Fra klokken").fill("10:00");
  await expect(dialog).toContainText("Ingen andre tildelte besøg med overlap");
  if (previous !== users.fieldA.id) {
    await dialog.getByLabel("Begrundelse").fill("Omfordelt til ledigt tidsrum på samme dag.");
    await dialog.getByRole("button", { name: "Gem besøg", exact: true }).click();
  } else await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(day.getByRole("article", { name: title })).toContainText("10:00 – 11:00");
  const room = "/opgaver?foto=" + pilot.duringId;
  const job = "/opgaver?job=" + pilot.duringId;
  const mobile = () =>
    browser.newContext({
      baseURL,
      serviceWorkers: "allow",
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: "da-DK",
      timezoneId: "Europe/Copenhagen",
      geolocation: { latitude: 56.1, longitude: 9.4 },
      permissions: ["geolocation"],
    });
  const former = await mobile();
  try {
    const old = await former.newPage();
    await restrictBackend(old);
    await signIntoJob(old, users.fieldB, "/opgaver");
    await expect(old.getByRole("heading", { name: "Mine opgaver", exact: true })).toBeVisible();
    await expect(
      old.getByText("Du har ingen tildelte opgaver med en gemt plan.", { exact: true }),
    ).toBeVisible();
    await expect(old.getByText(title, { exact: true })).toHaveCount(0);
  } finally {
    await former.close();
  }
  const field = await mobile();
  try {
    const worker = await field.newPage();
    await restrictBackend(worker);
    await signIntoJob(worker, users.fieldA, job);
    await expect(worker.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await worker.getByText("Registrér arbejdstid", { exact: true }).click();
    const past = worker.getByText("Seneste registrerede besøg", { exact: true });
    const start = worker.getByRole("button", { name: "Start timer", exact: true });
    const stop = worker.getByRole("button", { name: "Stop timer", exact: true });
    await expect(start.or(stop)).toBeVisible();
    if (!(await past.count()) && (await start.isVisible())) {
      await start.click();
      await expect(stop).toBeVisible();
    }
    if (await stop.isVisible()) {
      await expect(worker.getByRole("button", { name: "Stop timer", exact: true })).toBeVisible();
      await worker.reload();
      await worker.getByText("Registrér arbejdstid", { exact: true }).click();
      await worker.getByRole("button", { name: "Stop timer", exact: true }).click();
      await expect(worker.getByRole("button", { name: "Start timer", exact: true })).toBeVisible();
    }
    await expect(worker.getByText("Seneste registrerede besøg")).toBeVisible();
    console.log("QA: timerinterval er afsluttet.");
    await worker.goto("/opgaver?foto=" + pilot.beforeId);
    await addPhoto(worker, "Zonen før arbejdet");
    console.log("QA: originalen fra før-jobbet er verificeret.");
    await worker.goto(room);
    await addPhoto(worker, "Afmærkning langs brinken");
  } finally {
    await field.close();
  }
  for (const [user, label, role] of [
    [users.municipality, "Kommunens tilsynsbillede", "Kommune"],
    [users.builder, "Afspærring set fra byggepladsen", "Byggeledelse"],
  ] as const) {
    const context = await mobile();
    try {
      const contributor = await context.newPage();
      await restrictBackend(contributor);
      await signIntoJob(contributor, user, "/opgaver");
      const invitations = contributor.getByRole("region", { name: "Opgaver med fotoadgang" });
      await expect(invitations.getByRole("link")).toHaveCount(3);
      await invitations.getByRole("link", { name: pilot.projectName + " · " + title }).click();
      await expect(contributor).toHaveURL((url) => url.pathname + url.search === room);
      await expect(contributor.getByRole("region", { name: "Fælles fotolog" })).toContainText(
        "Afmærkning langs brinken",
      );
      await addPhoto(contributor, label, role === "Byggeledelse");
      console.log("QA verificeret fotobidrag", role);
      await expect(contributor.getByRole("figure").filter({ hasText: label })).toContainText(role);
      if (role === "Kommune") {
        await contributor.goto("/opgaver?foto=" + pilot.afterId);
        await addPhoto(contributor, "Brinken efter arbejdet");
      }
    } finally {
      await context.close();
    }
  }
});

test("driftslederen genåbner fem originaler fra kontrolpunktets fotolog og kort", async ({
  page,
  baseURL,
}) => {
  const hosted = test.info().config.configFile.endsWith("playwright.nature-pilot.config.ts");
  const { naturePilot: pilot } = hosted ? readHostedNaturePilot() : await fixture();
  if (hosted) {
    const origin = new URL(baseURL!).origin;
    await restrictPilotRequests(page, origin);
    await verifyHostedPilotBuild(page, origin);
  }
  await login(page, pilot.users.manager, pilot.organization);
  await page.goto("/opgaver?foto=" + pilot.duringId);
  await page.reload();
  const gallery = page.getByRole("region", { name: "Fælles fotolog" });
  await expect(gallery.getByRole("figure")).toHaveCount(3);
  await expect(gallery).toContainText("Byggeledelse");
  await expect(gallery).toContainText("Kommune");
  await expect(gallery.getByRole("button", { name: "Udskriv samlet fotolog" })).toBeVisible();
  await page.getByRole("link", { name: "Fotolog for kontrolpunktet" }).click();
  await expect(page.getByRole("heading", { name: "Samlet fotodokumentation" })).toBeVisible();
  await expect(page.getByRole("figure")).toHaveCount(5);
  const phases = page.getByRole("region", { name: "Dokumentation i de tre faser" });
  await expect(phases).toContainText("Før arbejdet · 1 foto");
  await expect(phases).toContainText("Under arbejdet · 3 fotos");
  await expect(phases).toContainText("Efter arbejdet · 1 foto");
  for (const contribution of [
    "Zonen før arbejdet",
    "Afmærkning langs brinken",
    "Brinken efter arbejdet",
  ])
    await expect(page.getByRole("figure").filter({ hasText: contribution })).toHaveCount(1);
  const mappedTitle = "Afspærring set fra byggepladsen";
  const gpsMarker = mappedTitle + " · Billedets GPS";
  await page.getByRole("button", { name: "Vis fotokort", exact: true }).click();
  const map = page.getByRole("region", { name: "Fotokort", exact: true });
  await map.getByTitle(gpsMarker, { exact: true }).click();
  await map.getByRole("button", { name: gpsMarker, exact: true }).click();
  const original = page.getByRole("dialog", { name: mappedTitle, exact: true });
  await expect(original.getByRole("link", { name: /Åbn i fuld størrelse/ })).toBeVisible();
  const naturalWidth = await original
    .getByRole("img", { name: mappedTitle, exact: true })
    .evaluate(async (image) => {
      const element = image as HTMLImageElement;
      await element.decode();
      return element.naturalWidth;
    });
  expect(naturalWidth).toBe(2700);
  await page.keyboard.press("Escape");
  await expect(original).toBeHidden();
  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.printRequested = "yes";
    };
  });
  await page.getByRole("button", { name: "Udskriv samlet fotolog" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-print-requested", "yes");
});

test("byggelederen ser samme verificerede original efter offline genåbning og genforbindelse", async ({
  browser,
  baseURL,
}) => {
  const hosted = test.info().config.configFile.endsWith("playwright.nature-pilot.config.ts");
  const { naturePilot: pilot } = hosted ? readHostedNaturePilot() : await fixture();
  const mobile = await browser.newContext({
    baseURL,
    serviceWorkers: "allow",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const phone = await mobile.newPage();
    if (hosted) {
      const origin = new URL(baseURL!).origin;
      await restrictPilotRequests(phone, origin);
      await verifyHostedPilotBuild(phone, origin);
    }
    await signIntoJob(phone, pilot.users.builder, "/opgaver?foto=" + pilot.duringId);
    const builderOriginal = phone
      .getByRole("figure")
      .filter({ hasText: "Afspærring set fra byggepladsen" });
    await expect(builderOriginal).toHaveCount(1);
    await phone.waitForFunction(
      async () =>
        (await navigator.serviceWorker.getRegistration("/opgaver"))?.active?.state === "activated",
      undefined,
      { timeout: 125_000 },
    );
    await mobile.setOffline(true);
    await phone.reload({ waitUntil: "domcontentloaded" });
    await expect(phone.getByRole("region", { name: "Fotokladder på telefonen" })).toBeAttached();
    await mobile.setOffline(false);
    await expect(builderOriginal).toHaveCount(1);
    await expect(builderOriginal.getByRole("img")).toBeVisible();
  } finally {
    await mobile.close();
  }
});
