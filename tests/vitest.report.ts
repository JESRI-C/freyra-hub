import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: { alias: { "@": resolve("src") } },
  test: { include: ["tests/job-report-*.test.ts"], environment: "node", testTimeout: 45000 },
  envDir: false,
});
