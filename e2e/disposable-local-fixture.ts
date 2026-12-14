import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export type FixtureActor = { id: string; email: string; password: string };
export type LocalFixture = {
  organization: string;
  manager: FixtureActor;
  field: FixtureActor;
  registryAdmin: FixtureActor;
  outsider: FixtureActor;
  collections: {
    customerId: string;
    customerName: string;
    lastContactId: string;
    lastContactName: string;
    lastMemberId: string;
    lastMemberName: string;
  };
  startActionId: string;
  workflow: {
    actionId: string;
    organizationId: string;
    projectId: string;
    planId: string;
    cardIds: string[];
  };
  api: { url: string; anonKey: string };
};
export async function fixture(): Promise<LocalFixture> {
  if (process.env.FREYRA_PLANNING_E2E !== "disposable-local")
    throw new Error("Browser acceptance requires the disposable local runner.");
  const data = JSON.parse(
    await readFile("tmp/planning-e2e/fixture.private.json", "utf8"),
  ) as LocalFixture;
  if (data.api.url !== "http://127.0.0.1:54321") throw new Error("Disposable local API required.");
  return data;
}
export async function login(
  page: Page,
  user: FixtureActor,
  organization: string,
  landing: "I dag" | "Mine opgaver" = "I dag",
) {
  // Both viewers also own a separate personal workspace. The role in the
  // selected synthetic project distinguishes a worker from a manager.
  await page.goto("/login?next=%2Fselect");
  await page.getByLabel("E-mail", { exact: true }).fill(user.email);
  await page.getByLabel("Adgangskode", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Log ind", exact: true }).click();
  await expect(page).toHaveURL(/\/select\/?$/);
  await page.getByRole("button", { name: new RegExp(`^${organization}`) }).click();
  await page.getByRole("button", { name: `Åbn ${organization}`, exact: true }).click();
  await expect(page).toHaveURL(
    landing === "Mine opgaver" ? /\/opgaver\/?$/ : /\/app\/overview\/?$/,
  );
  await expect(page.getByRole("heading", { name: landing, exact: true, level: 1 })).toBeVisible();
  const planning = page.getByRole("link", { name: "Åbn ugeplan", exact: true });
  if (landing === "Mine opgaver") {
    await expect(planning).toHaveCount(0);
  } else {
    await expect(planning).toBeVisible();
    await expect(planning).toHaveAttribute("href", "/app/work-orders?view=planning");
  }
}

// These navigation checks use only the displayed UI and also apply to the existing
// Haderslev scenarios. They never initialize, read or modify a test account.
export async function checkMainNavigation(page: Page) {
  const menu = page.getByRole("navigation", { name: "Hovedmenu", exact: true });
  for (const [label, href] of [
    ["I dag", "/app/overview"],
    ["Sager", "/app/work-orders?view=customers"],
    ["Ugeplan", "/app/work-orders?view=planning"],
    ["Kort og fotos", "/app/work-orders?view=map"],
    ["Rapporter", "/app/reports"],
    ["Mine opgaver", "/opgaver"],
    ["Funktionsoversigt", "/app/program"],
  ]) {
    const link = menu.getByRole("link", { name: label, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", href);
  }
  // The selected project group may already be open. Check the actual targets,
  // including collapsed categories, independently of role-specific extras.
  for (const route of [
    "/app/projects",
    "/app/construction",
    "/app/work-orders",
    "/app/program?visning=skyhost",
    "/app/connect/map",
    "/app/connect",
    "/app/lavbund",
    "/app/decisions",
    "/app/ledger",
    "/app/sources",
    "/app/connect/registry",
    "/app/impact",
    "/app/public-impact",
    "/app/settings",
    "/app/settings/users",
    "/app/system-test",
  ]) {
    await expect(menu.locator(`a[href="${route}"]`)).toHaveCount(1);
  }
}

export async function openProjectTool(page: Page, area: string, label: string, target: string) {
  const tools = page.locator("details").filter({
    has: page.locator('nav[aria-label="Projektets arbejdsområder"]'),
  });
  const expand = async () => {
    await expect(tools.locator(":scope > summary")).toBeVisible();
    if ((await tools.getAttribute("open")) === null)
      await tools.locator(":scope > summary").click();
  };
  await expand();
  const groups = tools.getByRole("navigation", { name: "Projektets arbejdsområder", exact: true });
  await expect(groups.getByRole("button")).toHaveCount(6);
  const group = groups.getByRole("button", { name: area, exact: true });
  if ((await group.getAttribute("aria-current")) !== "page") {
    await group.click();
    await expect(tools.locator(`nav[aria-label="Værktøjer: ${area}"]`)).toHaveCount(1);
    await expand();
  }
  const mobile = tools.getByRole("combobox");
  if (await mobile.isVisible()) {
    await mobile.selectOption({ label });
  } else {
    await tools
      .getByRole("navigation", { name: "Værktøjer: " + area, exact: true })
      .getByRole("button", { name: label, exact: true })
      .click();
  }
  const [key, value] = target.split("=");
  await expect(page).toHaveURL((url) => url.searchParams.get(key) === value);
}
