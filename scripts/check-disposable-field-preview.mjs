/** Exercise the actual scheduled entry point on the two private JPEGs left by Playwright. */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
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
async function checkPrivateJpeg(reader, allowed, bucket, path, size, hash) {
  const { data, error } = await reader.storage.from(bucket).download(path);
  if (!allowed) {
    const status = Number(error?.status ?? error?.statusCode);
    requireCheck(
      data === null &&
        error?.name === "StorageApiError" &&
        (status === 403 ||
          status === 404 ||
          (status === 400 &&
            ["403", "404", "NoSuchKey", "AccessDenied"].includes(String(error.statusCode)))),
      "outsider denied the same private JPEG",
    );
    return;
  }
  requireCheck(
    !error && data && data.type === "image/jpeg" && data.size === size,
    "private JPEG metadata",
  );
  const bytes = Buffer.from(await data.arrayBuffer());
  requireCheck(
    bytes.length > 4 &&
      bytes.readUInt16BE() === 0xffd8 &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9 &&
      createHash("sha256").update(bytes).digest("hex") === hash,
    "private JPEG integrity",
  );
}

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
      admin.from("field_photo_background_jobs").select("upload_id,stage,state,attempts,last_error"),
      "disposable queue",
    );
  const before = new Map((await queue()).map((row) => [row.upload_id, row]));
  const readOriginals = () =>
    result(
      admin
        .from("field_photo_uploads")
        .select("id,storage_path,payload")
        .eq("project_id", workflow.projectId)
        .eq("captured_action_id", workflow.actionId)
        .order("id"),
      "workflow originals",
    );
  const originals = await readOriginals();
  requireCheck(
    originals.length === 2 && new Set(originals.map((o) => o.payload.sha256)).size === 2,
    "exactly two distinct originals",
  );
  const ids = originals.map((o) => o.id);
  const rows = (table, fields) =>
    result(admin.from(table).select(fields).in("upload_id", ids).order("upload_id"), table);
  const receipts = () => rows("field_photo_receipts", "upload_id,sha256,status,size_bytes");
  const jobs = () =>
    rows("field_photo_background_jobs", "upload_id,stage,state,attempts,last_error");
  const previews = () =>
    rows(
      "field_photo_previews",
      "upload_id,project_id,object_id,object_version,object_updated_at,storage_path,source_sha256,sha256,size_bytes",
    );
  const verified = await receipts();
  requireCheck(
    verified.length === 2 && (await previews()).length === 0,
    "two receipts before preview",
  );
  for (const { id, payload, storage_path } of originals) {
    const receipt = verified.find((row) => row.upload_id === id);
    requireCheck(
      storage_path === `${workflow.projectId}/field-uploads/${id}/original` &&
        payload.mimeType === "image/jpeg" &&
        receipt?.status === "verified" &&
        receipt.sha256 === payload.sha256 &&
        receipt.size_bytes === payload.sizeBytes,
      "verified original JPEG receipt",
    );
    const initial = before.get(id);
    requireCheck(
      initial?.state === "pending" && initial.stage === "verify",
      "verified photo awaiting a preview",
    );
  }
  const bucket = await result(admin.storage.getBucket("field-photo-previews"), "preview bucket");
  requireCheck(bucket.public === false, "private preview bucket");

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
    // Other synthetic uploads left by concurrency tests may precede either original.
    let completed;
    for (let n = 0; n < 3; n++) {
      await tick();
      completed = await jobs();
      if (!completed.some((job) => job.state === "pending")) break;
    }
    requireCheck(
      completed.length === 2 &&
        completed.every((job) => job.stage === "done" && job.state === "ready" && !job.last_error),
      "both background previews ready",
    );
    const ready = await previews();
    requireCheck(
      ready.length === 2 &&
        new Set(ready.map((p) => p.object_id)).size === 2 &&
        new Set(ready.map((p) => p.sha256)).size === 2,
      "two distinct JPEG previews",
    );
    for (const { id, payload } of originals) {
      const preview = ready.find((row) => row.upload_id === id);
      requireCheck(
        preview?.project_id === workflow.projectId &&
          preview.source_sha256 === payload.sha256 &&
          preview.size_bytes > 0 &&
          preview.storage_path ===
            `${workflow.projectId}/field-previews/${id}/preview-jpeg1536-v1/${preview.sha256}.jpg`,
        "source and preview linkage",
      );
    }
    await tick();
    requireCheck(
      isDeepStrictEqual(await jobs(), completed) &&
        isDeepStrictEqual(await previews(), ready) &&
        isDeepStrictEqual(await receipts(), verified) &&
        isDeepStrictEqual(await readOriginals(), originals),
      "both previews, receipts and originals unchanged after another tick",
    );
    // The concurrency suites insert eight-byte SQL metadata without uploading a file.
    // Account for every failed attempt rather than ignoring unrelated errors on this tick.
    let placeholders = 0;
    const after = await queue();
    requireCheck(before.size === after.length, "queue membership unchanged");
    for (const item of after) {
      requireCheck(before.has(item.upload_id), "unexpected queue entry");
      if (ids.includes(item.upload_id)) {
        requireCheck(
          item.stage === "done" && item.state === "ready" && !item.last_error,
          "workflow preview still ready",
        );
        continue;
      }
      const previous = before.get(item.upload_id);
      if (isDeepStrictEqual(item, previous)) continue;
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
        for (const preview of ready) {
          const original = originals.find((o) => o.id === preview.upload_id);
          await checkPrivateJpeg(
            reader,
            actor === manager,
            "field-photo-previews",
            preview.storage_path,
            preview.size_bytes,
            preview.sha256,
          );
          await checkPrivateJpeg(
            reader,
            actor === manager,
            "project-media",
            original.storage_path,
            original.payload.sizeBytes,
            original.payload.sha256,
          );
        }
      } finally {
        await reader.auth.signOut({ scope: "local" });
      }
    }
    console.log(
      "workflow checkpoint: two scheduled previews verified, both originals unchanged, duplicate tick safe, outsider denied all four JPEGs",
    );
  } finally {
    await mf.dispose();
  }
}
