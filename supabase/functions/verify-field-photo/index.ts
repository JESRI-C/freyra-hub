import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { fieldPhotoVerificationForActor } from "../../../src/lib/field-photo-upload";
import {
  executeVerifyFieldPhoto,
  downloadAndHashFieldPhoto,
  type RequestClient,
  type PhotoVerificationRpcClient,
} from "../../../src/services/field-photo-verification.server";

function environmentKey(name: string, legacyName: string) {
  const keys = Deno.env.get(name);
  return (keys ? JSON.parse(keys).default : undefined) || Deno.env.get(legacyName);
}

Deno.serve(async (request: Request) => {
  const reply = (status: number, body: unknown) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reply(405, { error: "POST required" });
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(401, { error: "Sign in required" });
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = environmentKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
    if (!url || !publicKey) return reply(503, { error: "Verification unavailable" });
    const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
    const caller = createClient(url, publicKey, {
      auth,
      global: { headers: { Authorization: authorization } },
    });
    const { data, error } = await caller.auth.getUser(authorization.slice(7));
    if (error || !data.user) return reply(401, { error: "Sign in required" });
    const input = fieldPhotoVerificationForActor(await request.json(), data.user.id);
    const receipt = await executeVerifyFieldPhoto(
      input,
      data.user.id,
      caller as unknown as RequestClient,
      {
        writer: async () => {
          const secret = environmentKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
          if (!secret) throw new Error("Missing verifier configuration");
          return createClient(url, secret, { auth }) as unknown as PhotoVerificationRpcClient;
        },
        hash: (client, upload) => downloadAndHashFieldPhoto(client, upload, { supabaseUrl: url }),
      },
    );
    return reply(200, receipt);
  } catch {
    return reply(400, { error: "Original could not be verified" });
  }
});
