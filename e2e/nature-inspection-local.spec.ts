import { expect, test, type Page } from "@playwright/test";
import { fixture, login, type FixtureActor } from "./disposable-local-fixture";
import { syntheticPhoto } from "./synthetic-photo";
import { naturePilotApi, readHostedNaturePilot } from "./nature-pilot-hosted-fixture";

async function signIntoJob(page: Page, account: FixtureActor, next: string) {
  await page.goto("/login?next=" + encodeURIComponent(next));
  await page.getByLabel("E-mail", { exact: true }).fill(account.email);
  await page.getByLabel("Adgangskode", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Log ind", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === next);
}
async function addPhoto(page: Page, title: string) {
  await page.getByLabel("Tag eller vælg billede").setInputFiles({
    name: "syntetisk-feltfoto.png",
    mimeType: "image/png",
    buffer: syntheticPhoto(),
  });
  await page.getByLabel("Hvad viser billedet?").fill(title);
  await page.getByLabel("Bemærkning").fill("Syntetisk fotoprøve fra kontrolpunktet.");
  await page.getByRole("button", { name: "Brug telefonens position som observationssted" }).click();
  await expect(
    page.getByText("Observationssted: 56.10000, 9.40000", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Gem foto på opgaven" }).click();
  await expect(page.getByText("Billedet er verificeret og gemt på opgaven.")).toBeVisible();
  const entry = page
    .getByRole("figure")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(entry).toContainText("Billedet har ingen GPS-oplysninger.");
  await expect(entry).toContainText("Observationssted: 56.10000, 9.40000");
  await expect(entry.getByRole("img", { name: title })).toBeVisible();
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
    if (hosted) await target.route(/^https:\/\/[^/]+\.supabase\.co\//, route =>
      new URL(route.request().url()).origin === naturePilotApi ? route.continue() : route.abort());
  };
  await restrictBackend(page);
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
  await dialog.getByLabel("Udfører", { exact: true }).selectOption(users.fieldA.id);
  await dialog.getByLabel("Fra klokken").fill("09:30");
  await expect(dialog).toContainText("Sammenfald i klokkeslæt");
  await expect(dialog).toContainText("Før arbejdet");
  await dialog.getByLabel("Fra klokken").fill("10:00");
  await expect(dialog).toContainText("Ingen andre tildelte besøg med overlap");
  await dialog.getByLabel("Begrundelse").fill("Omfordelt til ledigt tidsrum på samme dag.");
  await dialog.getByRole("button", { name: "Gem besøg", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(day.getByRole("article", { name: title })).toContainText("10:00 – 11:00");
  const room = "/opgaver?foto=" + pilot.duringId;
  const job = "/opgaver?job=" + pilot.duringId;
  const mobile = () =>
    browser.newContext({
      baseURL,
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
    await expect(old.getByText(title, { exact: true })).toHaveCount(0);
  } finally {
    await former.close();
  }
  const field = await mobile();
  try {
    const worker = await field.newPage();
    await restrictBackend(worker);
    await signIntoJob(worker, users.fieldA, "/opgaver?foto=" + pilot.beforeId);
    await addPhoto(worker, "Zonen før arbejdet");
    await worker.goto(job);
    await expect(worker.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await worker.getByText("Registrér arbejdstid", { exact: true }).click();
    await worker.getByRole("button", { name: "Start timer", exact: true }).click();
    await expect(worker.getByRole("button", { name: "Stop timer", exact: true })).toBeVisible();
    await worker.reload();
    await worker.getByText("Registrér arbejdstid", { exact: true }).click();
    await worker.getByRole("button", { name: "Stop timer", exact: true }).click();
    await expect(worker.getByRole("button", { name: "Start timer", exact: true })).toBeVisible();
    await expect(worker.getByText("Seneste registrerede besøg")).toBeVisible();
    await worker.getByRole("link", { name: "Fælles fotodokumentation" }).click();
    await addPhoto(worker, "Afmærkning langs brinken");
  } finally {
    await field.close();
  }
  for (const [user, label, role] of [
    [users.builder, "Afspærring set fra byggepladsen", "Byggeledelse"],
    [users.municipality, "Kommunens tilsynsbillede", "Kommune"],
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
      await addPhoto(contributor, label);
      await expect(contributor.getByRole("figure").filter({ hasText: label })).toContainText(role);
      if (role === "Kommune") {
        await contributor.goto("/opgaver?foto=" + pilot.afterId);
        await addPhoto(contributor, "Brinken efter arbejdet");
      }
    } finally {
      await context.close();
    }
  }
  await page.goto(room);
  await page.reload();
  const gallery = page.getByRole("region", { name: "Fælles fotolog" });
  await expect(gallery.getByRole("figure")).toHaveCount(3);
  await expect(gallery).toContainText("Byggeledelse");
  await expect(gallery).toContainText("Kommune");
  await expect(gallery.getByRole("button", { name: "Udskriv samlet fotolog" })).toBeVisible();
  await page.getByRole("link", { name: "Fotolog for kontrolpunktet" }).click();
  await expect(page.getByRole("heading", { name: "Samlet fotodokumentation" })).toBeVisible();
  await expect(page.getByRole("figure")).toHaveCount(5);
  for (const contribution of ["Zonen før arbejdet", "Afmærkning langs brinken", "Brinken efter arbejdet"])
    await expect(page.getByRole("figure").filter({ hasText: contribution })).toHaveCount(1);
  await page.evaluate(() => { window.print = () => { document.documentElement.dataset.printRequested = "yes"; }; });
  await page.getByRole("button", { name: "Udskriv samlet fotolog" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-print-requested","yes");
});
