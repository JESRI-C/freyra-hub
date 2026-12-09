import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import { useMapContainerResize } from "@/hooks/use-map-container-resize";
import type { SeriesPhoto } from "@/services/work-order-photo-room";

export function WorkOrderPhotoMap({
  photos,
  onOpen,
}: {
  photos: SeriesPhoto[];
  onOpen: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const [message, setMessage] = useState("");
  useMapContainerResize(container, map);

  useEffect(() => {
    let active = true;
    setMessage("");
    void import("leaflet")
      .then((L) => {
        if (!active || !container.current) return;
        const instance = L.map(container.current, { scrollWheelZoom: false });
        map.current = instance;
        const points = new Map<
          string,
          { lat: number; lng: number; entries: { id: string; label: string }[] }
        >();
        for (const photo of photos) {
          for (const [source, point] of [
            ["Billedets GPS", photo.position],
            ["Observationssted", photo.observed_position],
          ] as const) {
            if (!point) continue;
            const key = point.lat + "," + point.lng;
            const group = points.get(key) ?? { ...point, entries: [] };
            group.entries.push({ id: photo.id, label: photo.title + " · " + source });
            points.set(key, group);
          }
        }
        for (const { lat, lng, entries } of points.values()) {
          const label = entries.map((entry) => entry.label).join(", ");
          const icon = document.createElement("span");
          icon.textContent = String(new Set(entries.map((entry) => entry.id)).size);
          icon.className =
            "grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-primary font-bold text-primary-foreground shadow";
          const marker = L.marker([lat, lng], {
            title: label,
            alt: label,
            icon: L.divIcon({
              html: icon,
              className: "",
              iconSize: [32, 32],
              iconAnchor: [16, 16],
            }),
          }).addTo(instance);
          const choices = document.createElement("div");
          for (const entry of entries) {
            const choice = document.createElement("button");
            choice.type = "button";
            choice.textContent = entry.label;
            choice.className = "block min-h-11 w-full px-2 text-left underline";
            choice.onclick = () => onOpen(entry.id);
            choices.append(choice);
          }
          marker.bindPopup(choices);
        }
        instance.fitBounds(
          Array.from(points.values(), ({ lat, lng }) => [lat, lng] as [number, number]),
          {
            maxZoom: 17,
            padding: [24, 24],
            animate: false,
          },
        );
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          maxZoom: 19,
        })
          .on("tileerror", () => {
            if (active)
              setMessage(
                "Baggrundskortet kunne ikke hentes. Du kan stadig åbne billederne fra kortets markører.",
              );
          })
          .addTo(instance);
      })
      .catch(() => {
        if (active) setMessage("Kortet kunne ikke åbnes. Billederne kan åbnes fra fotologgen.");
      });
    return () => {
      active = false;
      map.current?.remove();
      map.current = null;
    };
  }, [photos, onOpen]);

  return (
    <section aria-label="Fotokort" className="space-y-2 print:hidden">
      <div ref={container} className="relative z-0 h-80 w-full rounded-xl border" />
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
