// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePhotoAtlas } from "@/lib/photo-atlas";
import type { ProjectMediaItem } from "@/lib/platform/media-types";
import { actor, id, scope, submission } from "@/services/__tests__/work-order-submission-fixture";
import { AtlasPhotoSource } from "../AtlasPhotoSource";

const list = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/work-order-submission.functions", () => ({ listProjectWorkOrderSubmissions: list }));

// P2 has no camera position. Its time comes from the pinned original in submission 2.
const upload = "44444444-0000-4000-8000-000000000102";
const sha = "57807a7636b5e873f3c224fdf412b4da802ba67c6d874afcb1facde43aaf8ee3";
const photo = parsePhotoAtlas(JSON.stringify([{ id: upload, filename: "p2.png", sha256: sha }]))
  .photos[0];
const media: ProjectMediaItem = {
  id: upload,
  projectId: scope.projectId,
  actionId: scope.actionId,
  title: "P2",
  category: "field_photo",
  source: "field_upload",
  status: "ready",
  url: "https://example.invalid/private",
  isReportReady: false,
  uploadedAt: "2026-12-16T12:15:00Z",
  tags: [],
  sha256: sha,
};
function packet() {
  const row = submission(2);
  row.id = "22222222-0000-4000-8000-000000000204";
  const evidence = row.snapshot.evidence[0];
  evidence.id = "00000000-0000-4000-8000-000000000002";
  evidence.evidence_id = "22222222-0000-4000-8000-000000000302";
  evidence.observation_snapshot.version = 2;
  evidence.observation_snapshot.id = evidence.observation_version_id =
    "00000000-0000-4000-8000-000000000021";
  evidence.upload_id = evidence.original_snapshot.uploadId = upload;
  evidence.original_snapshot.storagePath = `${scope.projectId}/field-uploads/${upload}/original`;
  evidence.original_snapshot.sha256 = sha;
  evidence.original_snapshot.capturedAt = "2026-12-15T09:30:00Z";
  return row;
}

const changed = vi.fn();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  list.mockReset().mockResolvedValue({ items: [packet()] });
  changed.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(overrides: Partial<ComponentProps<typeof AtlasPhotoSource>> = {}) {
  await act(async () =>
    root.render(
      <AtlasPhotoSource
        actorId={actor}
        scope={scope}
        projectName="Prøvepark Nord"
        photo={photo}
        media={[media]}
        onChanged={changed}
        {...overrides}
      />,
    ),
  );
}
async function toggle() {
  await act(async () => host.querySelector("button")!.click());
}

describe("Vis kilde i fotoatlas", () => {
  it("slår først op ved åbning og viser P2 som bilag v1 til registrering og aflevering v2", async () => {
    const row = packet();
    row.snapshot.evidence.unshift(submission(1).snapshot.evidence[0]);
    list.mockResolvedValue({ items: [row] });
    await render();
    expect(list).not.toHaveBeenCalled();
    expect(host.textContent).toBe("Vis kilde");
    await toggle();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ...scope, beforeVersion: null, pageSize: 1 } }),
    );
    const text = host.textContent;
    expect(text).toContain("Prøvepark Nord");
    expect(text).toContain("p2.png");
    expect(text).toContain("Seneste aflevering");
    expect(text).toContain("Bilagsversion v1" + row.snapshot.evidence[1].id);
    expect(text).toContain(
      "Registreringsversion v2" + row.snapshot.evidence[1].observation_version_id,
    );
    expect(text).toContain("Afleveringsversion v2" + row.id);
    expect(host.querySelector("time")?.dateTime).toBe("2026-12-15T09:30:00Z");
    expect(text).toMatch(/10[.:]30 dansk tid/);
    expect(text).not.toContain("12:15");
    expect(text).not.toContain("private");
    await toggle();
    expect(host.textContent).toBe("Vis kilde");
    row.snapshot.evidence.reverse();
    await toggle();
    expect(list).toHaveBeenCalledTimes(2);
    expect(changed).not.toHaveBeenCalled();
  });

  it("bruger hverken uploadtid eller atlasets tid, hvis bilaget mangler optagetid", async () => {
    const row = packet();
    row.snapshot.evidence[0].original_snapshot.capturedAt = null;
    list.mockResolvedValue({ items: [row] });
    await render({ photo: { ...photo, time: "2026-12-15T14:00:00Z" } });
    await toggle();
    expect(host.textContent).toContain("Bilagsversion v1");
    expect(host.textContent).toContain("Ukendt optagetid");
    expect(host.querySelector("time")).toBeNull();
  });

  it("bevarer lokal kameratid uden at antage dansk tidszone", async () => {
    await render({ media: [], photo: { ...photo, time: "2026-12-15T09:30:00" } });
    await toggle();
    expect(host.textContent).toContain("09:30:00 · lokal tid, tidszone ukendt");
    expect(host.textContent).not.toContain("dansk tid");
  });

  it.each([
    { actorId: undefined },
    { media: [media, media] },
    { media: [{ ...media, status: "archived" as const }] },
    { media: [{ ...media, projectId: id(310) }] },
    { media: [{ ...media, actionId: null }] },
    { media: [{ ...media, sha256: "c".repeat(64) }] },
    { photo: { ...photo, sha256: null } },
    { media: [{ ...media, id: "p2" }], photo: { ...photo, id: "p2" } },
  ])("udelader opslag uden en entydig aktør, handling og mediefil (%#)", async (props) => {
    await render(props);
    await toggle();
    expect(list).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Ukendt bilagsversion");
    expect(host.textContent).toContain("Ukendt optagetid");
    expect(host.textContent).not.toContain("12:15");
  });

  it.each(["handling", "projekt", "sha", "upload", "pin", "dobbelt", "tilbagetrukket", "afvist"])(
    "viser ingen data fra et usikkert svar (%s)",
    async (fault) => {
      const row = packet();
      const evidence = row.snapshot.evidence[0];
      if (fault === "handling") await render({ media: [{ ...media, actionId: id(319) }] });
      else if (fault === "projekt") await render({ scope: { ...scope, organizationId: id(319) } });
      else await render();
      if (fault === "sha") evidence.original_snapshot.sha256 = "f".repeat(64);
      if (fault === "upload") {
        evidence.upload_id = evidence.original_snapshot.uploadId = id(332);
        evidence.original_snapshot.storagePath = `${scope.projectId}/field-uploads/${id(332)}/original`;
      }
      if (fault === "pin") evidence.observation_snapshot.id = id(321);
      if (fault === "dobbelt")
        row.snapshot.evidence.push({ ...evidence, id: id(317), evidence_id: id(318) });
      if (fault === "tilbagetrukket") evidence.state = "withdrawn";
      if (fault === "afvist") list.mockRejectedValue(new Error("privat fejl"));
      else list.mockResolvedValue({ items: [row] });
      await toggle();
      expect(host.textContent).toContain("Ukendt bilagsversion");
      expect(host.textContent).not.toContain(row.id);
      expect(host.textContent).not.toContain("privat fejl");
      expect(host.querySelector("time")).toBeNull();
    },
  );

  it.each(["afvist", "fjernet", "version", "sted"])(
    "lukker ved ændret kilde efter genåbning (%s)",
    async (change) => {
      await render();
      await toggle();
      expect(host.textContent).toContain("Bilagsversion v1");
      await toggle();
      const row = packet();
      if (change === "version") row.snapshot.evidence[0].version++;
      if (change === "sted") row.snapshot.plan.plan.locationNote = "Andet sted";
      if (change === "afvist") list.mockRejectedValue(new Error("Afvist"));
      else list.mockResolvedValue({ items: change === "fjernet" ? [] : [row] });
      await toggle();
      expect(changed).toHaveBeenCalledTimes(1);
      expect(host.textContent).toBe("Vis kilde");
    },
  );

  it("nulstiller efter en ændret placering, selv om fotoets id er uændret", async () => {
    await render();
    await toggle();
    await render({ photo: { ...photo, lat: 55, lon: 10 } });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("Vis kilde");
    await render();
    expect(host.textContent).toBe("Vis kilde");
  });

  it.each(["lukning", "aktørskift", "sagsskift"])(
    "ignorerer et sent svar efter %s",
    async (change) => {
      let finish!: (value: unknown) => void;
      list.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await render();
      await toggle();
      expect(host.textContent).toContain("Kontrollerer bilag");
      if (change === "lukning") await toggle();
      if (change === "aktørskift") await render({ actorId: id(345) });
      if (change === "sagsskift") await render({ scope: { ...scope, projectId: id(346) } });
      expect(list.mock.calls[0][0].signal.aborted).toBe(true);
      await render();
      await act(async () => finish({ items: [packet()] }));
      expect(host.textContent).toBe("Vis kilde");
      expect(changed).not.toHaveBeenCalled();
    },
  );
});
