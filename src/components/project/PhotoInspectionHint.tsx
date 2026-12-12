import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Eye, FileSearch, Info } from "lucide-react";
import {
  readPhotoHint,
  type PhotoHint,
  type PhotoInspectionSource,
} from "@/lib/photo-inspection-hint";

type HintState = PhotoHint | "empty" | "loading";
const explanations: Record<HintState, string> = {
  empty: "Der er ikke indlæst en analyse. Du kan stadig gennemgå originalen.",
  loading: "Kontrollerer, at svaret hører til dette foto og denne aflevering…",
  invalid: "Analysesvaret kunne ikke læses eller har et ukendt format.",
  mismatch: "Svaret passer ikke til jobbet, afleveringsversionen eller originalfotoet.",
  unavailable: "Billedanalysen gav ikke et brugbart svar. Gennemgå originalen manuelt.",
  review:
    "Se efter sløring og lysforhold på originalen. Vurdér selv, om dokumentationen er tilstrækkelig.",
  no_signal: "Analysen har ikke markeret billedet. Du skal stadig vurdere originalen.",
};

// Mount a separate instance for each authorized submission and original. No draft or server writes.
export function PhotoInspectionHint({
  source,
  disabled,
  photoKey,
  onFlag,
}: {
  source: PhotoInspectionSource;
  disabled: boolean;
  photoKey: string;
  onFlag: (key: string, flagged: boolean) => void;
}) {
  const [settled, setState] = useState<PhotoHint | "empty">("empty");
  const [pending, setPending] = useState(false);
  const state: HintState = pending && !disabled ? "loading" : settled;
  const [expanded, setExpanded] = useState(false);
  const attempt = useRef<symbol | null>(null);
  const details = useId();
  // Keep the last accepted warning while another file is being read. A new review
  // or closed submission must never consume the delayed response.
  useLayoutEffect(() => {
    if (disabled) {
      attempt.current = null;
      setPending(false);
    }
    return () => {
      attempt.current = null;
    };
  }, [disabled]);
  const flagged = settled === "review";
  useEffect(() => {
    if (!flagged) return;
    onFlag(photoKey, true);
    return () => onFlag(photoKey, false);
  }, [flagged, photoKey, onFlag]);
  const Icon = state === "review" ? Eye : state === "no_signal" ? FileSearch : Info;
  const label =
    state === "review"
      ? "Efterse foto"
      : state === "no_signal"
        ? "Intet udslag"
        : state === "loading"
          ? "Kontrollerer svar"
          : "Analyse utilgængelig";
  async function inspect(file: File) {
    if (disabled) return;
    const request = Symbol();
    attempt.current = request;
    setPending(true);
    const result = await readPhotoHint(source, file);
    if (attempt.current === request) {
      setPending(false);
      setState(result);
    }
  }
  return (
    <div className="space-y-1 rounded-xl border bg-card px-3 py-2 text-sm [overflow-wrap:anywhere]">
      <div role="status" aria-atomic="true">
        <p className="flex items-center gap-2 font-semibold">
          <Icon
            aria-hidden
            className={
              state === "review" ? "size-4 text-amber-800" : "size-4 text-muted-foreground"
            }
          />
          {label}
          {(state === "review" || state === "no_signal") && (
            <span className="text-xs font-normal text-muted-foreground">Forsøg</span>
          )}
        </p>
        {(expanded || state !== "empty") && <p className="mt-1">{explanations[state]}</p>}
      </div>
      <button
        type="button"
        className="min-h-11 font-medium text-primary underline underline-offset-2"
        aria-expanded={expanded}
        aria-controls={details}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Skjul billedkontrol" : "Vis billedkontrol"}
      </button>
      <div id={details} hidden={!expanded} className="space-y-2 pb-1">
        <p>
          Afleveringsversion {source.version} · Originalens SHA-256{" "}
          <code className="break-all text-xs">{source.sha256}</code>
        </p>
        <p className="text-muted-foreground">
          Du kan åbne et lokalt svar fra billedforsøget. Afsenderen er ubekræftet. Svaret bliver kun
          vist her og indgår hverken i godkendelsen eller rapporten.
        </p>
        <label className="relative inline-flex min-h-11 max-w-full items-center rounded-lg border px-3 font-medium focus-within:ring-2 focus-within:ring-primary">
          Åbn analysesvar (JSON)
          <input
            type="file"
            accept=".json,application/json"
            className="absolute inset-0 w-full cursor-pointer opacity-0"
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void inspect(file);
            }}
          />
        </label>
        {state !== "empty" && (
          <button
            type="button"
            className="min-h-11 px-3 underline"
            disabled={disabled}
            onClick={() => {
              attempt.current = null;
              setPending(false);
              setState("empty");
            }}
          >
            Ryd svar
          </button>
        )}
      </div>
    </div>
  );
}
