import { useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { MAX_FIELD_PHOTO_BYTES } from "@/lib/field-photo-upload";
import { WorkOrderPhotoDraftQueue, roomDraftSavedEvent } from "./WorkOrderPhotoDraftQueue";
import { WorkOrderPhotoMap } from "./WorkOrderPhotoMap";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { saveRoomDraft } from "@/services/work-order-photo-drafts";
import type { PhotoPoint } from "@/lib/field-photo-position";
import {
  contributorLabels,
  fetchPhotoInvitations,
  fetchPhotoRoom,
  fetchRoomPhotos,
  fetchSeriesJobs,
  fetchSeriesPhotos,
  setPhotoCheckpoint,
  photoPhaseLabels,
  getRoomPhotoUrl,
  listPhotoContributors,
  setPhotoContributor,
  type ContributorRole,
  type PhotoRoom,
  type PhotoPhase,
  type PhotoSeriesJob,
  type SeriesPhoto,
} from "@/services/work-order-photo-room";

const button = "min-h-11 rounded-xl border px-4 py-2 text-sm font-medium disabled:opacity-50";
const control = "block min-h-11 w-full rounded-xl border bg-background px-3 py-2";
function roleName(role: ContributorRole | null) {
  return role ? contributorLabels[role] : "Projektteam";
}
function dateTime(value: string) {
  return new Date(value).toLocaleString("da-DK", { timeZone: "Europe/Copenhagen" });
}
function coords(point: PhotoPoint) {
  return point.lat.toFixed(5) + ", " + point.lng.toFixed(5);
}

export function PhotoInvitationList({ actorId }: { actorId: string }) {
  const invites = useQuery({
    queryKey: ["work-photo-invitations", actorId],
    queryFn: () => fetchPhotoInvitations(actorId),
    retry: false,
  });
  if (!invites.data?.length) return null;
  return (
    <section className="space-y-2 rounded-xl border p-3" aria-label="Opgaver med fotoadgang">
      <h2 className="font-semibold">Opgaver med fotoadgang</h2>
      <ul>
        {invites.data.map((item) => (
          <li key={item.action_id}>
            <Link
              to="/opgaver"
              search={{ foto: item.action_id }}
              className="inline-block py-2 underline"
            >
              {item.project_name} · {item.title}
            </Link>{" "}
            · {roleName(item.contributor_role)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PhotoContributorSettings({
  actorId,
  actionId,
}: {
  actorId: string;
  actionId: string;
}) {
  const [email, setEmail] = useState(""),
    [role, setRole] = useState<ContributorRole>("site_manager");
  const [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [opened, setOpened] = useState(false);
  const people = useQuery({
    queryKey: ["work-photo-contributors", actorId, actionId],
    queryFn: () => listPhotoContributors(actorId, actionId),
    enabled: opened,
    retry: false,
  });
  async function save(address: string, assignment: ContributorRole | null) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await setPhotoContributor(actorId, actionId, address, assignment);
      await people.refetch();
      setMessage(assignment ? "Fotoadgang gemt." : "Fotoadgang fjernet.");
      setEmail("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Adgangen kunne ikke gemmes.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <details
      className="rounded-xl border p-3"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary className="min-h-11 cursor-pointer font-medium">
        Byggeledelsens og kommunens fotoadgang
      </summary>
      <p className="text-sm">
        Giv en person med en GoFreyra-konto adgang til at se og tilføje billeder på denne opgave.
        Personen finder opgaven under Mine opgaver.
      </p>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save(email, role);
        }}
      >
        <label className="block">
          Personens e-mail
          <input
            required
            type="email"
            className={control}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="block">
          Fotorolle
          <select
            className={control}
            value={role}
            onChange={(e) => setRole(e.target.value as ContributorRole)}
          >
            <option value="site_manager">Byggeledelse</option>
            <option value="municipality">Kommune</option>
          </select>
        </label>
        <button className={button} disabled={busy}>
          Gem fotoadgang
        </button>
      </form>
      {people.data?.map((person) => (
        <div
          key={person.email}
          className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
        >
          {person.email} · {roleName(person.contributor_role)}
          <button className={button} disabled={busy} onClick={() => void save(person.email, null)}>
            Fjern fotoadgang
          </button>
        </div>
      ))}
      {message && <p role="status">{message}</p>}
      {(error || people.error) && <p role="alert">{error || people.error?.message}</p>}
    </details>
  );
}
export function PhotoCheckpointSettings({
  actorId,
  actionId,
}: {
  actorId: string;
  actionId: string;
}) {
  const [opened, setOpened] = useState(false),
    [edit, setEdit] = useState<{ name: string; phase: PhotoPhase }>(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const active = useQuery({
    queryKey: ["work-photo-checkpoint", actorId, actionId],
    queryFn: () => fetchSeriesJobs(actorId, actionId, true),
    enabled: opened,
    retry: false,
  });
  const current = active.data?.find((job) => job.action_id === actionId);
  const entry = edit ?? { name: current?.checkpoint ?? "", phase: current?.phase ?? "before" };
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !edit) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await setPhotoCheckpoint(actorId, actionId, edit.name, edit.phase);
      await active.refetch();
      setEdit(undefined);
      setMessage("Kontrolpunkt og fase er gemt.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kontrolpunktet kunne ikke gemmes.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details onToggle={(e) => setOpened(e.currentTarget.open)} className="rounded-xl border p-3">
      <summary className="min-h-11 cursor-pointer font-medium">Kontrolpunkt og fotofase</summary>
      <p className="text-sm">
        Brug samme kontrolpunktsnavn på sagens opgaver før, under og efter arbejdet.
      </p>
      <form className="space-y-2" onSubmit={(e) => void save(e)}>
        <fieldset className="space-y-2" disabled={busy || !active.isSuccess}>
          <label className="block">
            Kontrolpunktsnavn
            <input
              className={control}
              required
              maxLength={160}
              value={entry.name}
              onChange={(e) => setEdit({ ...entry, name: e.target.value })}
            />
          </label>
          <label className="block">
            Fase
            <select
              className={control}
              value={entry.phase}
              onChange={(e) => setEdit({ ...entry, phase: e.target.value as PhotoPhase })}
            >
              {(Object.keys(photoPhaseLabels) as PhotoPhase[]).map((phase) => (
                <option key={phase} value={phase}>
                  {photoPhaseLabels[phase]}
                </option>
              ))}
            </select>
          </label>
          <button className={button} disabled={!edit || !entry.name.trim()}>
            Gem kontrolpunkt og fase
          </button>
        </fieldset>
      </form>
      {message && <p role="status">{message}</p>}
      {(error || active.error) && <p role="alert">{error || active.error?.message}</p>}
    </details>
  );
}

export function WorkOrderPhotoRoom({
  actorId,
  actionId,
  report,
}: {
  actorId: string;
  actionId: string;
  report?: "punkt" | "sag";
}) {
  const room = useQuery({
    queryKey: ["work-photo-room", actorId, actionId],
    queryFn: () => fetchPhotoRoom(actorId, actionId),
    retry: false,
    refetchOnReconnect: "always",
  });
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4">
      <Link to="/opgaver" className="inline-block min-h-11 underline print:hidden">
        Mine opgaver
      </Link>
      <h1 className="text-2xl font-semibold">
        {report ? "Samlet fotodokumentation" : "Fælles fotodokumentation"}
      </h1>
      {!report && (
        <WorkOrderPhotoDraftQueue
          key={actorId + ":" + actionId}
          actorId={actorId}
          actionId={actionId}
        />
      )}
      {room.isPending && <p role="status">Henter opgaven…</p>}
      {room.error && (
        <div>
          <p role="alert">{room.error.message}</p>
          <button type="button" className={button} onClick={() => void room.refetch()}>
            Hent fotolog igen
          </button>
        </div>
      )}
      {room.data && !room.isError && <Gallery actorId={actorId} room={room.data} report={report} />}
    </main>
  );
}
function Gallery({
  actorId,
  room,
  report,
}: {
  actorId: string;
  room: PhotoRoom;
  report?: "punkt" | "sag";
}) {
  const gallery = useRef<HTMLElement>(null);
  const [printError, setPrintError] = useState("");
  const [printing, setPrinting] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [openPhotoId, setOpenPhotoId] = useState("");
  const photos = useQuery({
    queryKey: ["work-photo-entries", actorId, room.actionId, report ?? "opgave"],
    queryFn: async (): Promise<{ jobs: PhotoSeriesJob[]; entries: SeriesPhoto[] }> =>
      report
        ? fetchSeriesPhotos(actorId, room, report === "punkt")
        : { jobs: [], entries: await fetchRoomPhotos(actorId, room) },
    retry: false,
    refetchOnReconnect: "always",
  });
  const entries = photos.isSuccess ? photos.data.entries : [];
  const hasPositions = entries.some((entry) => entry.position || entry.observed_position);
  const openPhoto = entries.find((entry) => entry.id === openPhotoId);
  async function printGallery() {
    if (!photos.data?.entries.length || printing) return;
    setPrinting(true);
    setPrintError("");
    try {
      const images = Array.from(gallery.current?.querySelectorAll("figure img") ?? []);
      if (images.length !== photos.data.entries.length) throw new Error();
      await Promise.all(
        images.map((element) => {
          const image = element as HTMLImageElement;
          image.loading = "eager";
          return image.decode();
        }),
      );
      window.print();
    } catch {
      setPrintError("Vent til alle billeder er hentet. Hent eventuelt billedet igen før udskrift.");
    } finally {
      setPrinting(false);
    }
  }
  return (
    <>
      <header>
        <p className="text-sm">{room.projectName}</p>
        <h2 className="text-xl font-medium">
          {report === "sag"
            ? "Hele sagen"
            : report === "punkt"
              ? (photos.data?.jobs.find((job) => job.action_id === room.actionId)?.checkpoint ??
                "Opgavens kontrolpunkt")
              : room.title}
        </h2>
        <nav className="mt-2 flex flex-wrap gap-3 print:hidden" aria-label="Fotologgens omfang">
          {report && (
            <Link className="py-2 underline" to="/opgaver" search={{ foto: room.actionId }}>
              Fotolog for opgaven
            </Link>
          )}
          {report !== "punkt" && (
            <Link
              className="py-2 underline"
              to="/opgaver"
              search={{ foto: room.actionId, rapport: "punkt" }}
            >
              Fotolog for kontrolpunktet
            </Link>
          )}
          {report !== "sag" && (
            <Link
              className="py-2 underline"
              to="/opgaver"
              search={{ foto: room.actionId, rapport: "sag" }}
            >
              Fotolog for hele sagen
            </Link>
          )}
        </nav>
      </header>
      {report && photos.isSuccess && (
        <PhaseOverview jobs={photos.data.jobs} photos={photos.data.entries} />
      )}
      {!report && room.canUpload && <Capture actorId={actorId} room={room} />}
      <section ref={gallery} className="space-y-3" aria-label="Fælles fotolog">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">Fotolog</h2>
          {hasPositions && (
            <button
              type="button"
              className={button + " print:hidden"}
              aria-expanded={showMap}
              onClick={() => setShowMap(!showMap)}
            >
              {showMap ? "Skjul fotokort" : "Vis fotokort"}
            </button>
          )}
          <button
            className={button + " print:hidden"}
            disabled={photos.isFetching}
            onClick={() => void photos.refetch()}
          >
            Opdater billeder
          </button>
          {!!photos.data?.entries.length && (
            <button
              className={button + " print:hidden"}
              disabled={photos.isFetching || printing || photos.isError}
              onClick={() => void printGallery()}
            >
              {printing ? "Klargør billeder…" : "Udskriv samlet fotolog"}
            </button>
          )}
        </div>
        {printError && (
          <p role="alert" className="print:hidden">
            {printError}
          </p>
        )}
        {showMap && hasPositions && <WorkOrderPhotoMap photos={entries} onOpen={setOpenPhotoId} />}
        {openPhoto && (
          <OriginalPhoto actorId={actorId} photo={openPhoto} close={() => setOpenPhotoId("")} />
        )}
        {photos.isFetching && <p role="status">Henter billeder…</p>}
        {photos.error && <p role="alert">{photos.error.message}</p>}
        {photos.isSuccess &&
          (!photos.data.entries.length ? (
            <p>Der er endnu ingen synlige, verificerede billeder.</p>
          ) : (
            <ol className="space-y-4">
              {photos.data.entries.map((photo) => (
                <li key={photo.id}>
                  <Photo actorId={actorId} photo={photo} onOpen={setOpenPhotoId} />
                </li>
              ))}
            </ol>
          ))}
      </section>
    </>
  );
}
function PhaseOverview({ jobs, photos }: { jobs: PhotoSeriesJob[]; photos: SeriesPhoto[] }) {
  const checkpoints = Array.from(new Set(jobs.map((job) => job.checkpoint)));
  return (
    <section className="space-y-2" aria-label="Dokumentation i de tre faser">
      {checkpoints.map((checkpoint) => (
        <div key={checkpoint ?? ""} className="rounded-xl border p-3">
          <h3 className="font-semibold">{checkpoint ?? "Uden angivet kontrolpunkt"}</h3>
          <ul>
            {(Object.keys(photoPhaseLabels) as PhotoPhase[]).map((phase) => {
              const count = photos.filter(
                (photo) => photo.job?.checkpoint === checkpoint && photo.job.phase === phase,
              ).length;
              return (
                <li key={phase}>
                  {photoPhaseLabels[phase]} ·{" "}
                  {count
                    ? count + " " + (count === 1 ? "foto" : "fotos")
                    : "Ingen synlig fotodokumentation"}
                </li>
              );
            })}
          </ul>
          {jobs
            .filter((job) => job.checkpoint === checkpoint && job.submission_id)
            .map((job) => (
              <p key={job.action_id} className="mt-2 break-all text-sm">
                {job.title} · Afleveringsversion {job.submission_version} · {job.submission_id}
              </p>
            ))}
        </div>
      ))}
    </section>
  );
}
function OriginalPhoto({
  actorId,
  photo,
  close,
}: {
  actorId: string;
  photo: SeriesPhoto;
  close: () => void;
}) {
  const original = useQuery({
    queryKey: ["work-photo-original", actorId, photo.id],
    queryFn: () => getRoomPhotoUrl(actorId, photo),
    refetchOnMount: "always",
    retry: false,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[95dvh] w-[95vw] max-w-4xl overflow-auto"
      >
        <DialogTitle>{photo.title}</DialogTitle>
        {original.isFetching && <p role="status">Henter originalen…</p>}
        {original.isError && (
          <button className={button} onClick={() => void original.refetch()}>
            Hent originalen igen
          </button>
        )}
        {original.isSuccess && !original.isFetching && (
          <a href={original.data} target="_blank" rel="noreferrer" className="space-y-2 underline">
            <img
              src={original.data}
              alt={photo.title}
              className="max-h-[65dvh] w-full object-contain"
            />
            <span>Åbn i fuld størrelse</span>
          </a>
        )}
      </DialogContent>
    </Dialog>
  );
}
function Photo({
  actorId,
  photo,
  onOpen,
}: {
  actorId: string;
  photo: SeriesPhoto;
  onOpen: (id: string) => void;
}) {
  const [failedUrl, setFailedUrl] = useState("");
  const url = useQuery({
    queryKey: ["work-photo-image", actorId, photo.id],
    queryFn: () => getRoomPhotoUrl(actorId, photo),
    staleTime: 240_000,
    retry: false,
  });
  return (
    <figure className="break-inside-avoid space-y-2 rounded-xl border p-3">
      {url.data && !url.isError && (
        <img
          src={url.data}
          alt={photo.title}
          onError={() => setFailedUrl(url.data ?? "")}
          onLoad={() => setFailedUrl("")}
          loading="lazy"
          className="max-h-96 max-w-full object-contain"
        />
      )}
      {(url.isError || (!!url.data && failedUrl === url.data)) && (
        <button className={button + " print:hidden"} onClick={() => void url.refetch()}>
          Hent billedet igen
        </button>
      )}
      <figcaption className="space-y-1">
        <h3 className="font-medium">{photo.title}</h3>
        <button
          type="button"
          className="min-h-11 underline print:hidden"
          onClick={() => onOpen(photo.id)}
        >
          Åbn original
        </button>
        {photo.job && (
          <p className="text-sm">
            {[
              photo.job.checkpoint,
              photo.job.phase && photoPhaseLabels[photo.job.phase],
              photo.job.title,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {photo.note && <p className="whitespace-pre-wrap">{photo.note}</p>}
        <p className="text-sm">
          {roleName(photo.contributor_role)} ·{" "}
          {photo.contributor_name || "Bruger " + photo.contributor_id.slice(-8)}
        </p>
        <p className="text-sm">
          {photo.captured_at ? "Optaget " + dateTime(photo.captured_at) + " · " : ""}Registreret{" "}
          {dateTime(photo.registered_at)}
        </p>
        <p className="text-sm">
          {photo.position
            ? "Billedets GPS: " + coords(photo.position)
            : "Billedet har ingen GPS-oplysninger."}
        </p>
        {photo.observed_position && photo.position_note && (
          <p className="text-sm">
            Observationssted: {coords(photo.observed_position)} · {photo.position_note}
          </p>
        )}
      </figcaption>
    </figure>
  );
}

function Capture({ actorId, room }: { actorId: string; room: PhotoRoom }) {
  const [file, setFile] = useState<File | null>(null),
    [title, setTitle] = useState(""),
    [note, setNote] = useState("");
  const [position, setPosition] = useState<PhotoPoint | null>(null),
    [busy, setBusy] = useState(false),
    [locating, setLocating] = useState(false);
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const lock = useRef(false),
    input = useRef<HTMLInputElement>(null);
  function changed() {
    setMessage("");
    setError("");
  }
  function locate() {
    if (!navigator.geolocation) {
      setError("Telefonens position er utilgængelig.");
      return;
    }
    setLocating(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => {
        changed();
        setPosition({ lat: c.latitude, lng: c.longitude });
        setLocating(false);
      },
      () => {
        setError("Telefonens position kunne ikke hentes. Du kan stadig gemme billedet.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !file || !title.trim()) return;
    if (file.size === 0 || file.size > MAX_FIELD_PHOTO_BYTES || !file.type.startsWith("image/")) {
      setError("Vælg en billedfil på højst 50 MB.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await saveRoomDraft(actorId, room, file, title.trim(), note, position);
      setMessage("Originalen er gemt på telefonen.");
      setFile(null);
      setTitle("");
      setNote("");
      setPosition(null);
      if (input.current) input.current.value = "";
      window.dispatchEvent(new Event(roomDraftSavedEvent));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Billedet kunne ikke gemmes. Prøv igen.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="space-y-3 rounded-xl border p-3 print:hidden" onSubmit={(e) => void save(e)}>
      <h2 className="font-semibold">Tilføj feltfoto</h2>
      <fieldset disabled={busy || locating} className="space-y-3">
        <label className="block">
          Tag eller vælg billede
          <input
            ref={input}
            className={control}
            type="file"
            accept="image/*"
            required
            onChange={(e) => {
              changed();
              setFile(e.target.files?.[0] ?? null);
              setPosition(null);
            }}
          />
        </label>
        <label className="block">
          Hvad viser billedet?
          <input
            className={control}
            required
            maxLength={160}
            value={title}
            onChange={(e) => {
              changed();
              setTitle(e.target.value);
            }}
          />
        </label>
        <label className="block">
          Bemærkning
          <textarea
            className={control}
            maxLength={4000}
            value={note}
            onChange={(e) => {
              changed();
              setNote(e.target.value);
            }}
          />
        </label>
        {position && <p>Observationssted: {coords(position)}</p>}
        <button type="button" className={button} onClick={locate}>
          {locating ? "Henter position…" : "Brug telefonens position som observationssted"}
        </button>
        <button className={button} disabled={!file || !title.trim()}>
          Gem foto på opgaven
        </button>
      </fieldset>
      {busy && <p role="status">Gemmer originalen på telefonen…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
