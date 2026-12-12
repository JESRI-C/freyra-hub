/** Exercise the actual scheduled entry point on the private synthetic photo left by Playwright. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { build } from "esbuild";
import { Log, LogLevel, Miniflare } from "miniflare";

function requireCheck(ok, label) {
  if (!ok) throw new Error("Disposable field photo check failed: " + label);
}
async function result(operation, label) {
  const { data, error } = await operation;
  requireCheck(!error && data != null, label);
  return data;
}
const digest = async (blob) =>
  createHash("sha256")
    .update(new Uint8Array(await blob.arrayBuffer()))
    .digest("hex");

export async function checkFieldPhotoWorker(local, workflow, manager, outsider) {
  requireCheck(
    process.env.CI === "true" &&
      process.argv.slice(2).join(" ") === "--disposable-local" &&
      local.API_URL === "http://127.0.0.1:54321" &&
      local.DB_URL === "postgresql://postgres:postgres@127.0.0.1:54322/postgres" &&
      local.SERVICE_ROLE_KEY &&
      local.ANON_KEY &&
      workflow?.projectId &&
      workflow?.actionId &&
      manager.email.endsWith("@example.test") &&
      outsider.email.endsWith("@example.test") &&
      manager.id !== outsider.id,
    "local synthetic target",
  );
  const client = (key) =>
    createClient(local.API_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  const admin = client(local.SERVICE_ROLE_KEY);
  const queue = () =>
    result(
      admin.from("field_photo_background_jobs").select("upload_id,state,attempts,last_error"),
      "disposable queue",
    );
  const before = new Map((await queue()).map((row) => [row.upload_id, row]));
  const original = await result(
    admin
      .from("field_photo_uploads")
      .select("id,storage_path,payload")
      .eq("project_id", workflow.projectId)
      .eq("captured_action_id", workflow.actionId)
      .single(),
    "exactly one original",
  );
  const row = (table, fields) =>
    result(admin.from(table).select(fields).eq("upload_id", original.id).single(), table);
  const job = () => row("field_photo_background_jobs", "stage,state");
  const receipt = await row("field_photo_receipts", "sha256,status");
  requireCheck(
    receipt.status === "verified" && receipt.sha256 === original.payload.sha256,
    "original receipt",
  );
  const initial = await job();
  requireCheck(
    initial.state === "pending" && initial.stage === "verify",
    "verified photo awaiting a preview",
  );

  const outfile = resolve("tmp/planning-e2e/field-worker.mjs");
  await build({
    entryPoints: ["workers/field-photos/index.ts"],
    outfile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    mainFields: ["module", "main"],
    conditions: ["workerd", "worker", "browser"],
    external: ["node:*"],
    tsconfig: "tsconfig.field-photos.json",
  });
  const mf = new Miniflare({
    modules: true,
    scriptPath: outfile,
    // Last date supported by the pinned local workerd. Hosted compatibility is tested separately.
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["nodejs_compat"],
    images: { binding: "IMAGES" },
    log: new Log(LogLevel.ERROR),
    outboundService: { network: { allow: ["127.0.0.1/32"] } },
    bindings: {
      SUPABASE_URL: local.API_URL,
      SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
      FIELD_PHOTO_ENVIRONMENT: "local",
      FIELD_PHOTO_PROCESSING_ENABLED: "true",
    },
  });
  try {
    const worker = await mf.getWorker();
    const tick = async () => {
      const outcome = await worker.scheduled({ cron: "*/2 * * * *" });
      requireCheck(outcome.outcome === "ok", "scheduled event");
    };
    // Other synthetic uploads left by concurrency tests may precede this one in the queue.
    for (let n = 0; n < 3 && (await job()).state === "pending"; n++) await tick();
    const completed = await job();
    requireCheck(
      completed.stage === "done" && completed.state === "ready",
      "background preview ready",
    );
    const preview = await row(
      "field_photo_previews",
      "object_id,storage_path,source_sha256,sha256,size_bytes",
    );
    requireCheck(
      preview.source_sha256 === receipt.sha256 && preview.size_bytes > 0,
      "source and preview linkage",
    );
    await tick();
    const repeated = await row("field_photo_previews", "object_id,sha256");
    requireCheck(
      repeated.object_id === preview.object_id && repeated.sha256 === preview.sha256,
      "idempotent preview",
    );
    // The concurrency suites insert eight-byte SQL metadata without uploading a file.
    // Account for every failed attempt rather than ignoring unrelated errors on this tick.
    let placeholders = 0;
    const after = await queue();
    requireCheck(before.size === after.length, "queue membership unchanged");
    for (const item of after) {
      requireCheck(before.has(item.upload_id), "unexpected queue entry");
      if (item.upload_id === original.id) {
        requireCheck(item.state === "ready" && !item.last_error, "workflow preview still ready");
        continue;
      }
      const previous = before.get(item.upload_id);
      if (
        item.attempts === previous.attempts &&
        item.state === previous.state &&
        item.last_error === previous.last_error
      )
        continue;
      const { payload, project_id } = await result(
        admin
          .from("field_photo_uploads")
          .select("payload,project_id")
          .eq("id", item.upload_id)
          .single(),
        "concurrency photo",
      );
      requireCheck(
        project_id !== workflow.projectId &&
          payload.originalName === "synthetic.jpg" &&
          payload.sizeBytes === 8 &&
          payload.sha256 === "a".repeat(64) &&
          payload.mimeType === "image/jpeg",
        "non-workflow attempts belong only to SQL placeholders",
      );
      requireCheck(
        item.state === "retry_wait" && item.last_error === "processing_failed",
        "missing fixture bytes stay retryable",
      );
      placeholders++;
    }
    console.log(
      `workflow checkpoint: ${placeholders} metadata-only concurrency fixtures awaiting retry`,
    );
    for (const actor of [manager, outsider]) {
      const reader = client(local.ANON_KEY);
      const login = await result(
        reader.auth.signInWithPassword({ email: actor.email, password: actor.password }),
        "reader login",
      );
      requireCheck(login.user?.id === actor.id, "session identity");
      try {
        const { data, error } = await reader.storage
          .from("field-photo-previews")
          .download(preview.storage_path);
        if (actor === manager) {
          requireCheck(
            !error &&
              data &&
              data.type === "image/jpeg" &&
              data.size === preview.size_bytes &&
              (await digest(data)) === preview.sha256,
            "private JPEG integrity",
          );
          const source = await result(
            reader.storage.from("project-media").download(original.storage_path),
            "original read after preview",
          );
          requireCheck((await digest(source)) === receipt.sha256, "original still intact");
        } else {
          const status = Number(error?.status ?? error?.statusCode);
          requireCheck(
            !data &&
              error?.name === "StorageApiError" &&
              (status === 403 ||
                status === 404 ||
                (status === 400 &&
                  ["403", "404", "NoSuchKey", "AccessDenied"].includes(String(error.statusCode)))),
            "outsider denied the same preview",
          );
        }
      } finally {
        await reader.auth.signOut({ scope: "local" });
      }
    }
    console.log(
      "workflow checkpoint: scheduled preview verified, original unchanged, duplicate tick safe, outsider denied",
    );
  } finally {
    await mf.dispose();
  }
}
