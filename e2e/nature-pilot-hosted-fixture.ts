import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { LocalFixture } from "./disposable-local-fixture";

export const naturePilotApi = "https://wmxmdoqqxchaxtqockqz.supabase.co";
const naturePilotWorker = "https://gofreyra-vandloeb-pilot.jesper-riel.workers.dev";
const naturePilotStorage = "https://wmxmdoqqxchaxtqockqz.storage.supabase.co";
export function readHostedNaturePilot() {
  const expected = process.env.FREYRA_NATURE_PILOT_ORIGIN;
  if (expected !== naturePilotWorker)
    throw new Error("Angiv vandløbspilotens Worker for at starte hosted QA.");
  const data = JSON.parse(readFileSync("tmp/riverbank-schema/qa.private.json", "utf8")) as {
    apiUrl: string;
    baseURL: string;
    naturePilot: LocalFixture["naturePilot"];
  };
  if (data.apiUrl !== naturePilotApi || data.baseURL.replace(/\/$/, "") !== expected)
    throw new Error("QA-fixturen matcher ikke det valgte pilotmiljø.");
  return data;
}

export async function restrictPilotRequests(page: Page, appOrigin: string) {
  await page.context().route(/^https?:\/\//, (route) => {
    const origin = new URL(route.request().url()).origin;
    return [appOrigin, naturePilotApi, naturePilotStorage].includes(origin)
      ? route.continue()
      : route.abort();
  });
}

/** Inspect the public Vite configuration of the loaded login app before entering any credentials. */
export async function verifyHostedPilotBuild(page: Page, appOrigin: string) {
  const found = new Set<string>();
  const responses: Promise<void>[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin !== appOrigin || !url.pathname.endsWith(".js")) return;
    responses.push(
      response
        .text()
        .then((text) => {
          for (const match of text.matchAll(/["']?VITE_SUPABASE_URL["']?\s*:\s*["']([^"']+)["']/g))
            found.add(match[1].replace(/\/$/, ""));
        })
        .catch(() => undefined),
    );
  });
  await page.goto(appOrigin + "/login");
  await page.getByLabel("E-mail", { exact: true }).waitFor();
  await page.waitForLoadState("networkidle");
  await Promise.all(responses);
  if (new URL(page.url()).origin !== appOrigin || found.size !== 1 || !found.has(naturePilotApi))
    throw new Error(
      "Login-appens Vite-konfiguration kunne ikke bekræftes som den isolerede pilot.",
    );
}
