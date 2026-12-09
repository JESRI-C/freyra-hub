import { defineConfig } from "@playwright/test";
import pilot from "./playwright.nature-pilot.config";

export default defineConfig(pilot, {
  testMatch: "nature-report-hosted.spec.ts",
  outputDir: "tmp/riverbank-schema/playwright-report",
});
