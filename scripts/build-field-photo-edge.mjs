import { build } from "esbuild";

// Package the same verifier used by the app into a single deployable Supabase function.
await build({
  entryPoints: ["supabase/functions/verify-field-photo/index.ts"],
  outfile: "tmp/edge-functions/verify-field-photo/index.mjs",
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  alias: { zod: "npm:zod@4.6.7" },
  external: ["npm:*", "node:crypto"],
  legalComments: "none",
});
