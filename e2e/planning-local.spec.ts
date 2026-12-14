import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { checkMainNavigation, fixture, login } from "./disposable-local-fixture";

test("planner saves a new version through the real server and retains it after reload", async ({
  page,
}) => {
  const data = await fixture();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page, data.manager, data.organization);
  await checkMainNavigation(page);
  await page.getByRole("link", { name: "Åbn ugeplan", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/work-orders\?view=planning$/);
  await page.getByLabel("Dato i ugen", { exact: true }).fill("2026-11-23");
  const week = page.getByRole("region", { name: "Ugeplan på tværs af sager", exact: true });
  const monday = week.getByRole("region", { name: "Plan for 2026-11-23", exact: true });
  const tuesday = week.getByRole("region", { name: "Plan for 2026-11-24", exact: true });
  const wednesday = week.getByRole("region", { name: "Plan for 2026-11-25", exact: true });
  await expect(monday).toContainText("Syntetisk opgave A");
  await expect(tuesday).toContainText("Syntetisk opgave B");
  await expect(week.getByRole("region", { name: "Opgaver uden fuld planperiode" })).toContainText(
    "Syntetisk opgave uden datoer",
  );
  await expect(tuesday).not.toContainText("Syntetisk opgave uden datoer");
  await expect(page.locator("body")).not.toContainText("Skjult syntetisk opgave");
  await monday
    .getByRole("button", { name: "Planlæg Syntetisk opgave A i Syntetisk sag A", exact: true })
    .click();
  const editor = page.getByRole("dialog");
  await editor.getByRole("button", { name: "Rediger plan som ny version", exact: true }).click();
  await editor.getByLabel("Planlagt fra", { exact: true }).fill("2026-11-25");
  await editor.getByLabel("Planlagt til", { exact: true }).fill("2026-11-26");
  await editor.getByLabel("Årsag til planændring", { exact: true }).fill("Syntetisk omplanlægning");
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("alert")).toContainText("Gem eller fortryd din kladde");
  await expect(editor.getByLabel("Planlagt fra", { exact: true })).toHaveValue("2026-11-25");
  await editor.getByRole("button", { name: "Gem planversion", exact: true }).click();
  await expect(editor.getByText("Planversion 2 er gemt.", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(wednesday).toContainText("Syntetisk opgave A");
  await expect(monday).not.toContainText("Syntetisk opgave A");
  await expect(tuesday).toContainText("Syntetisk opgave B");
  await page.reload();
  await expect(page.getByLabel("Dato i ugen", { exact: true })).toHaveValue("2026-11-23");
  await expect(wednesday).toContainText("Syntetisk opgave A");
  await expect(monday).not.toContainText("Syntetisk opgave A");
  await mkdir("tmp/planning-e2e/screens", { recursive: true });
  await week.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "tmp/planning-e2e/screens/desktop.png", fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await wednesday.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: "tmp/planning-e2e/screens/mobile.png", fullPage: false });
  expect(errors).toEqual([]);
});

test("field account is denied the planner by the real server", async ({ page }) => {
  const data = await fixture();
  await login(page, data.field, data.organization, "Mine opgaver");
  // A direct link still needs server-side authorization even if the worker starts elsewhere.
  await page.goto("/app/work-orders?view=planning");
  await expect(page).toHaveURL(/\/app\/work-orders\?view=planning$/);
  const denial = page.getByRole("alert").filter({
    hasText: "Du har ikke adgang til arbejdsordrerne i dette udvalg.",
  });
  await expect(denial).toBeVisible();
  await expect(
    denial.getByRole("link", { name: "Gå til mine opgaver", exact: true }),
  ).toHaveAttribute("href", "/opgaver");
  await expect(page.getByRole("region", { name: "Ugeplan på tværs af sager" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Syntetisk opgave A");
});

test("assigned worker confirms start with server time while the device clock is ahead", async ({
  page,
}) => {
  const data = await fixture();
  await login(page, data.field, data.organization, "Mine opgaver");
  await page.goto(`/opgaver?job=${encodeURIComponent(data.startActionId)}`);
  await expect(
    page.getByRole("heading", { name: "Syntetisk jobstart", exact: true }),
  ).toBeVisible();
  await page.getByText("Status og logbog", { exact: true }).click();
  const status = page.getByRole("region", { name: "Operationel status og logbog", exact: true });
  await expect(status).toContainText("Status: Tildelt · version 3");
  await status.getByRole("button", { name: "Registrer start", exact: true }).click();
  await page.clock.setFixedTime(new Date(Date.now() + 120_000));
  await status.getByRole("button", { name: "Indsæt tidspunkt nu", exact: true }).click();
  await expect(status.getByLabel("Kilde til starttidspunkt", { exact: true })).toHaveValue(
    "Egenregistrering med serverens ur",
  );
  await status.getByRole("button", { name: "Gem statusversion", exact: true }).click();
  await expect(status).toContainText("Status: Påbegyndt · version 4");
  await expect(status).toContainText("Kilde: Egenregistrering med serverens ur. Bekræftet af Dig.");
  await page.reload();
  await page.getByText("Status og logbog", { exact: true }).click();
  await expect(status).toContainText("Status: Påbegyndt · version 4");
  await expect(status).toContainText("Kilde: Egenregistrering med serverens ur. Bekræftet af Dig.");
});
