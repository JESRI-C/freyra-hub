import { describe, expect, it, vi } from "vitest";
import {
  signWorkOrderCapturedPhotoOriginal,
  signWorkOrderEvidenceOriginal,
} from "../work-order-evidence-original.server";
import { actor, id, scope, version } from "./work-order-evidence-fixture";
const pin = () => ({
  ...scope,
  id: version().id,
  actorId: actor,
  original: version().original_snapshot,
});
const input = { ...scope, id: version().id, expectedActorId: actor };
const origin = "https://example.supabase.co";
const url = () =>
  `${origin}/storage/v1/object/sign/project-media/${pin().original.storagePath}?token=synthetic`;
function setup(value = url(), configuredOrigin = origin) {
  const rpc = vi.fn().mockResolvedValue({ data: pin(), error: null });
  const sign = vi.fn().mockResolvedValue({ data: { signedUrl: value }, error: null });
  const from = vi.fn().mockReturnValue({ createSignedUrl: sign });
  const signer = vi.fn().mockResolvedValue({ storage: { from } });
  return { client: { rpc }, rpc, sign, from, deps: { signer, origin: configuredOrigin } };
}
describe("exact-reference original signing", () => {
  it("uses the authenticated Storage client when the server has no privileged key", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("SUPABASE_URL", origin);
    const s = setup();
    const client = { rpc: s.rpc, storage: { from: s.from } };
    try {
      expect(await signWorkOrderEvidenceOriginal(client, actor, input)).toMatchObject({
        url: url(),
        sha256: pin().original.sha256,
      });
      expect(s.rpc).toHaveBeenCalledTimes(2);
      expect(s.sign).toHaveBeenCalledWith(pin().original.storagePath, 60);
      s.sign.mockResolvedValue({ data: null, error: { code: "42501" } });
      await expect(signWorkOrderEvidenceOriginal(client, actor, input)).rejects.toHaveProperty(
        "code",
        "unavailable",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("signs only the authorized pinned original for sixty seconds and rechecks access", async () => {
    const s = setup();
    expect(await signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps)).toEqual({
      url: url(),
      expiresIn: 60,
      sha256: "a".repeat(64),
    });
    expect(s.from).toHaveBeenCalledWith("project-media");
    expect(s.sign).toHaveBeenCalledWith(pin().original.storagePath, 60);
    expect(s.rpc).toHaveBeenCalledTimes(2);
  });
  it("does not instantiate the privileged signer before access succeeds", async () => {
    const s = setup();
    s.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    await expect(
      signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
    ).rejects.toHaveProperty("code", "access");
    expect(s.deps.signer).not.toHaveBeenCalled();
  });
  it("opens an authorized original on the configured Supabase CLI loopback origin", async () => {
    const localOrigin = "http://127.0.0.1:54321";
    const localUrl = url().replace(origin, localOrigin);
    const s = setup(localUrl, localOrigin);
    expect(await signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps)).toEqual({
      url: localUrl,
      expiresIn: 60,
      sha256: "a".repeat(64),
    });
    expect(s.rpc).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["http://example.supabase.co", "http://example.supabase.co"],
    ["http://127.0.0.1.attacker.test:54321", "http://127.0.0.1.attacker.test:54321"],
    ["http://127.0.0.1:54322", "http://127.0.0.1:54322"],
    ["http://127.0.0.1:54321", origin],
    ["http://user:pass@127.0.0.1:54321", "http://127.0.0.1:54321"],
  ])("withholds an original for HTTP or mismatched origin %s", async (base, configured) => {
    const s = setup(url().replace(origin, base), configured);
    await expect(
      signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
    ).rejects.toHaveProperty("code", "unavailable");
  });
  it("still checks the pinned path and fragment on the loopback origin", async () => {
    const localOrigin = "http://127.0.0.1:54321";
    for (const value of [url().replace("/original?", "/other?"), url() + "#fragment"]) {
      const s = setup(value.replace(origin, localOrigin), localOrigin);
      await expect(
        signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
      ).rejects.toHaveProperty("code", "unavailable");
    }
  });
  it("checks actor before any RPC", async () => {
    const s = setup();
    await expect(
      signWorkOrderEvidenceOriginal(s.client, id(2), input, s.deps),
    ).rejects.toHaveProperty("code", "access");
    expect(s.rpc).not.toHaveBeenCalled();
  });
  it.each([
    { projectId: id(22) },
    { actorId: id(2) },
    { actionId: id(32) },
    { id: id(92) },
    { original: { ...pin().original, storagePath: "arbitrary/private-file" } },
  ])("rejects a mismatched authorization response", async (change) => {
    const s = setup();
    s.rpc.mockResolvedValue({ data: { ...pin(), ...change }, error: null });
    await expect(
      signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
    ).rejects.toBeInstanceOf(Error);
    expect(s.sign).not.toHaveBeenCalled();
  });
  it("withholds the URL when permission is revoked during signing", async () => {
    const s = setup();
    s.rpc
      .mockResolvedValueOnce({ data: pin(), error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    await expect(
      signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
    ).rejects.toHaveProperty("code", "access");
    expect(s.sign).toHaveBeenCalledOnce();
  });
  it("withholds the URL when the object identity changes during signing", async () => {
    const s = setup();
    s.rpc.mockResolvedValueOnce({ data: pin(), error: null }).mockResolvedValueOnce({
      data: { ...pin(), original: { ...pin().original, objectVersion: "changed" } },
      error: null,
    });
    await expect(
      signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
    ).rejects.toHaveProperty("code", "conflict");
  });
  it.each([
    "https://attacker.test/path",
    url().replace("https:", "http:"),
    url().replace("/original?", "/other?"),
    url().replace("https://", "https://user:pass@"),
    url() + "#fragment",
    url().split("?")[0],
    "malformed",
  ])("rejects unsafe signed URL %s", async (value) => {
    const s = setup(value);
    await expect(
      signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps),
    ).rejects.toHaveProperty("code", "unavailable");
  });
  it("sanitizes unexpected upstream exceptions", async () => {
    const s = setup();
    s.sign.mockRejectedValue(new Error("secret service credential"));
    const error = await signWorkOrderEvidenceOriginal(s.client, actor, input, s.deps).catch(
      (e) => e,
    );
    expect(error.code).toBe("unavailable");
    expect(error.message).not.toContain("secret");
  });

  it("uses the same signer with exact captured-task authorization", async () => {
    const s = setup();
    const original = {
      ...pin().original,
      workOrder: {
        schema: "freyra.field-photo-work-order/v1",
        actionId: scope.actionId,
        organizationId: scope.organizationId,
        planVersionId: id(100),
      },
    };
    const capture = { ...pin(), id: original.uploadId, original };
    s.rpc.mockResolvedValue({ data: capture, error: null });
    await signWorkOrderCapturedPhotoOriginal(s.client, actor, { ...input, id: capture.id }, s.deps);
    expect(s.rpc).toHaveBeenCalledWith(
      "get_work_order_captured_photo_original",
      expect.objectContaining({ p_id: capture.id, p_action_id: scope.actionId }),
    );
    expect(s.sign).toHaveBeenCalledWith(original.storagePath, 60);
    expect(s.rpc).toHaveBeenCalledTimes(2);
  });
  it("refuses a captured original with another capture task before loading the signer", async () => {
    const s = setup();
    const original = {
      ...pin().original,
      workOrder: {
        schema: "freyra.field-photo-work-order/v1",
        actionId: id(32),
        organizationId: scope.organizationId,
        planVersionId: null,
      },
    };
    s.rpc.mockResolvedValue({ data: { ...pin(), id: original.uploadId, original }, error: null });
    await expect(
      signWorkOrderCapturedPhotoOriginal(
        s.client,
        actor,
        { ...input, id: original.uploadId },
        s.deps,
      ),
    ).rejects.toHaveProperty("code", "access");
    expect(s.deps.signer).not.toHaveBeenCalled();
  });
});
