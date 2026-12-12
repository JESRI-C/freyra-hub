import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: { alias: { "@": resolve("src") } },
  test: { include: ["tests/job-report-export.test.ts"], environment: "node", testTimeout: 25000 },
  envDir: false,
});
