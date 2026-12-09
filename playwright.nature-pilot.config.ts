import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import local from "./playwright.planning.config";
import { readHostedNaturePilot } from "./e2e/nature-pilot-hosted-fixture";

const pilot = readHostedNaturePilot();
const chromeInstalled = [
  process.env.ProgramFiles,
  process.env["ProgramFiles(x86)"],
  process.env.LocalAppData,
].some((root) => root && existsSync(join(root, "Google/Chrome/Application/chrome.exe")));
export default defineConfig(local, {
  testMatch: "nature-inspection-local.spec.ts",
  outputDir: "tmp/riverbank-schema/playwright",
  use: {
    baseURL: pilot.baseURL,
    serviceWorkers: "block",
    channel: process.platform === "win32" ? (chromeInstalled ? "chrome" : "msedge") : undefined,
  },
});
