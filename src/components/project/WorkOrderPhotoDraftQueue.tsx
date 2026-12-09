import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { OfflinePhotoItem } from "@/lib/field-offline";
import {
  openRoomDraftStore,
  pendingRoomDrafts,
  syncRoomDrafts,
} from "@/services/work-order-photo-drafts";
import { prepareFieldOfflineShell } from "@/services/field-offline-shell";

export const roomDraftSavedEvent = "gofreyra-room-photo-saved";
export function WorkOrderPhotoDraftQueue({
  actorId,
  actionId,
}: {
  actorId: string;
  actionId: string;
}) {
  const cache = useQueryClient();
  const [rows, setRows] = useState<OfflinePhotoItem[]>([]),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [progress, setProgress] = useState<{ id: string; percent: number }>();
  const request = useRef<(id?: string) => void>(() => {});
  const [shell, setShell] = useState<"ready" | "failed">();
  useEffect(() => {
    let active = true;
    if (navigator.onLine && navigator.serviceWorker && window.isSecureContext)
      void prepareFieldOfflineShell("/opgaver").then(
        () => {
          if (active) setShell("ready");
        },
        () => {
          if (active) setShell("failed");
        },
      );
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (typeof indexedDB === "undefined") return;
    let active = true,
      running = false,
      again = false;
    let controller = new AbortController();
    let resumeNetworkRetries = true;
    const refresh = async (retryId?: string) => {
      if (!active) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const store = await openRoomDraftStore(actionId);
        try {
          const drafts = await pendingRoomDrafts(store, actorId, actionId);
          if (!active) return;
          setRows(drafts);
          if (!drafts.length) return;
          if (retryId) {
            const selected = drafts.find((row) => row.id === retryId);
            if (
              selected &&
              (selected.state === "retry" || selected.state === "blocked") &&
              selected.lastError !== "cancelled"
            )
              await store.retry(actorId, selected.id);
          }
          if (navigator.onLine === false) return;
          if (resumeNetworkRetries) {
            resumeNetworkRetries = false;
            for (const row of drafts)
              if (row.state === "retry" && row.id !== retryId) await store.retry(actorId, row.id);
          }
          setError("");
          const completed = await syncRoomDrafts(
            store,
            actorId,
            actionId,
            controller.signal,
            (id, percent) => {
              if (active) setProgress({ id, percent });
            },
          );
          if (!active) return;
          setRows(await pendingRoomDrafts(store, actorId, actionId));
          if (completed) {
            setMessage("Billedet er verificeret og gemt på opgaven.");
            await Promise.all([
              cache.invalidateQueries({ queryKey: ["work-photo-room", actorId, actionId] }),
              cache.invalidateQueries({ queryKey: ["work-photo-entries", actorId] }),
            ]);
          }
        } finally {
          store.close();
        }
      } catch (e) {
        if (active)
          setError(e instanceof Error ? e.message : "Telefonens fotokladder kunne ikke hentes.");
      } finally {
        running = false;
        if (active) {
          setProgress(undefined);
          if (again) {
            again = false;
            void refresh();
          }
        }
      }
    };
    request.current = (id) => void refresh(id);
    const wake = () => void refresh();
    const saved = () => {
      setMessage("");
      wake();
    };
    const leave = () => controller.abort();
    const resume = () => {
      resumeNetworkRetries = true;
      if (controller.signal.aborted) controller = new AbortController();
      wake();
    };
    window.addEventListener(roomDraftSavedEvent, saved);
    window.addEventListener("online", resume);
    window.addEventListener("offline", leave);
    window.addEventListener("pageshow", resume);
    window.addEventListener("pagehide", leave);
    const timer = window.setInterval(wake, 10000);
    wake();
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener(roomDraftSavedEvent, saved);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", leave);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("pagehide", leave);
    };
  }, [actorId, actionId, cache]);
  return (
    <section aria-label="Fotokladder på telefonen" className="space-y-2 print:hidden">
      {rows.length > 0 && (
        <>
          <h2 className="font-semibold">Gemte fotokladder på denne opgave</h2>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id} className="rounded-xl border p-3">
                <strong>{row.payload.title}</strong>
                <p className="text-sm">
                  {row.payload.originalName} · {row.payload.description}
                </p>
                <p className="text-sm">
                  {progress?.id === row.id
                    ? "Sender originalen · " + progress.percent + "%"
                    : row.lastError === "cancelled"
                      ? "Opgaven er aflyst. Originalen er bevaret."
                      : row.state === "blocked"
                        ? "Afventer adgang eller kontrol af originalen."
                        : "Originalen er gemt på telefonen. Overførslen genoptages med netforbindelse."}
                </p>
                {(row.state === "retry" || row.state === "blocked") &&
                  row.lastError !== "cancelled" && (
                    <button
                      type="button"
                      className="min-h-11 rounded-xl border px-3"
                      onClick={() => request.current(row.id)}
                    >
                      Prøv at sende igen
                    </button>
                  )}
              </li>
            ))}
          </ul>
        </>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {rows.length > 0 && shell === "ready" && (
        <p className="text-sm">Opgaven kan genåbnes uden net på denne telefon.</p>
      )}
      {rows.length > 0 && shell === "failed" && (
        <p className="text-sm">
          Kladden er gemt. Genåbning af siden kræver net, indtil programfilerne er hentet.
        </p>
      )}
    </section>
  );
}
