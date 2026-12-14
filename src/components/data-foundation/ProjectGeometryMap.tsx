import { useEffect, useRef, useState } from "react";
import { watchMapTiles, type TileStatus } from "./map-tile-status";
import { useMapContainerResize } from "@/hooks/use-map-container-resize";
import type { GeoJSON as LeafletGeoJSON, Map as LeafletMap, PathOptions } from "leaflet";
import "leaflet/dist/leaflet.css";
import type { ProjectGeometry } from "@/lib/supabase/types";
import type { BufferZonesGeoJSON } from "@/services/geo-service";
import { MapPin, AlertTriangle } from "lucide-react";
import type { ProjectMediaItem } from "@/lib/platform/media-types";
import { MEDIA_CATEGORY_LABELS } from "@/lib/platform/media-types";
import type { LineString } from "geojson";

export type ReachOverlay = {
  line: LineString;
  pick?: (lng: number, lat: number) => void;
  selected?: LineString;
  station?: [number, number];
  photo?: [number, number];
};

interface ProjectGeometryMapProps {
  geometry: ProjectGeometry;
  projectName: string;
  height?: number;
  mediaItems?: ProjectMediaItem[];
  reach?: ReachOverlay;
}

type ActiveBuffer = "none" | "100m" | "500m" | "1000m";

const BUFFER_STYLES: Record<Exclude<ActiveBuffer, "none">, PathOptions> = {
  "100m": { color: "#2BC48A", weight: 1.5, fillOpacity: 0.08, dashArray: "4 4" },
  "500m": { color: "#3B82F6", weight: 1.5, fillOpacity: 0.06, dashArray: "4 4" },
  "1000m": { color: "#8B5CF6", weight: 1.5, fillOpacity: 0.04, dashArray: "4 4" },
};

export function ProjectGeometryMap({
  geometry,
  projectName,
  height = 360,
  mediaItems,
  reach,
}: ProjectGeometryMapProps) {
  const hasReach = !!reach;
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<LeafletMap | null>(null);
  useMapContainerResize(mapRef, mapInstance);
  const bufferDataRef = useRef<BufferZonesGeoJSON | null>(null);
  const bufferLayerRef = useRef<LeafletGeoJSON | null>(null);

  const [activeBuffer, setActiveBuffer] = useState<ActiveBuffer>("none");
  const [ready, setReady] = useState(0);
  const [bufferReady, setBufferReady] = useState(0);
  const [tileStatus, setTileStatus] = useState<TileStatus>(null);
  const [bufferError, setBufferError] = useState(false);

  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;
    if (!geometry.hasValidGeometry && !geometry.centroid) return;

    let cancelled = false;
    let stopWatching: (() => void) | undefined;
    setTileStatus(null);
    bufferDataRef.current = null;
    bufferLayerRef.current = null;
    setBufferError(false);

    (async () => {
      const L = await import("leaflet");
      if (cancelled || !mapRef.current) return;

      const iconProto = L.Icon.Default.prototype as unknown as Record<string, unknown>;
      delete iconProto["_getIconUrl"];
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
        iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
        shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
      });

      const addBackground = (map: LeafletMap, maxZoom: number) => {
        const tiles = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '© <a href="https://openstreetmap.org">OpenStreetMap</a>',
          maxZoom,
        });
        stopWatching = watchMapTiles(map, tiles, setTileStatus);
        tiles.addTo(map);
      };

      if (geometry.hasValidGeometry && geometry.polygon) {
        const map = L.map(mapRef.current, {
          zoomControl: true,
          scrollWheelZoom: false,
          trackResize: !hasReach,
        });
        addBackground(map, 19);

        const latLngs = geometry.polygon.coordinates.map((ring) =>
          ring.map((c) => [c[1], c[0]] as [number, number]),
        );
        const poly = L.polygon(latLngs, {
          color: "#2BC48A",
          weight: 2.5,
          opacity: 0.9,
          fillColor: "#2BC48A",
          fillOpacity: 0.15,
        }).addTo(map);

        if (geometry.centroid && !hasReach) {
          L.marker([geometry.centroid.lat, geometry.centroid.lng])
            .addTo(map)
            .bindPopup(`<strong>${projectName}</strong>`);
        }

        map.fitBounds(poly.getBounds(), { padding: [32, 32] });
        mapInstance.current = map;
      } else if (geometry.centroid) {
        const map = L.map(mapRef.current, {
          zoomControl: true,
          scrollWheelZoom: false,
          trackResize: !hasReach,
        });
        addBackground(map, 18);
        map.setView([geometry.centroid.lat, geometry.centroid.lng], 14);
        L.marker([geometry.centroid.lat, geometry.centroid.lng])
          .addTo(map)
          .bindPopup(`<strong>${projectName}</strong><br/>Estimeret position`)
          .openPopup();
        mapInstance.current = map;
      }

      // ── Media markers ─────────────────────────────────────────────────────────
      if (mediaItems && mediaItems.length > 0 && mapInstance.current) {
        const geoMediaItems = mediaItems.filter((m) => !!m.coordinates);
        for (const item of geoMediaItems) {
          if (!item.coordinates) continue;
          const mediaIcon = L.divIcon({
            html: `<div style="width:16px;height:16px;border-radius:50%;background:#F59E0B;border:2px solid white;box-shadow:0 1px 4px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;font-size:8px;">📷</div>`,
            className: "",
            iconSize: [16, 16],
            iconAnchor: [8, 8],
          });
          L.marker([item.coordinates.lat, item.coordinates.lng], { icon: mediaIcon })
            .addTo(mapInstance.current)
            .bindPopup(
              `<strong>${item.title}</strong><br/>${MEDIA_CATEGORY_LABELS[item.category]}<br/><small>${new Date(item.capturedAt ?? item.uploadedAt).toLocaleDateString("da-DK")}</small>`,
            );
        }
      }

      setReady((n) => n + 1);
      try {
        const { buildBufferZonesGeoJSON } = await import("@/services/geo-service");
        const buffers = await buildBufferZonesGeoJSON(geometry);
        if (cancelled) return;
        bufferDataRef.current = buffers;
        setBufferReady((n) => n + 1);
        setBufferError(!buffers);
      } catch {
        if (!cancelled) setBufferError(true);
      }
    })();

    return () => {
      cancelled = true;
      stopWatching?.();
      if (mapInstance.current) {
        mapInstance.current.remove();
        mapInstance.current = null;
      }
    };
  }, [geometry, projectName, mediaItems, hasReach]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!map || !reach) return;
    let cancelled = false;
    let group: import("leaflet").LayerGroup | undefined;
    void import("leaflet").then((L) => {
      if (cancelled || mapInstance.current !== map) return;
      group = L.layerGroup().addTo(map);
      if (reach.pick) {
        const pick = reach.pick;
        const target = L.geoJSON(reach.line, {
          style: { weight: 24, opacity: 0, className: "reach-hit" },
        }).addTo(group);
        target.on("click", (event) => pick(event.latlng.lng, event.latlng.lat));
      }
      L.geoJSON(reach.line, {
        interactive: false,
        style: { color: "#286584", weight: 4, className: "reach-line" },
      }).addTo(group);
      if (reach.selected)
        L.geoJSON(reach.selected, {
          interactive: false,
          style: { color: "#073e35", weight: 8, className: "reach-selected" },
        }).addTo(group);
      if (reach.station)
        L.circleMarker(reach.station, {
          radius: 8,
          color: "#fff",
          weight: 2,
          fillColor: "#ba531c",
          fillOpacity: 1,
          className: "reach-station",
        })
          .bindTooltip("Valgt station")
          .addTo(group);
      if (reach.photo)
        L.circleMarker(reach.photo, {
          radius: 11,
          color: "#4830a5",
          fillOpacity: 0.1,
          className: "reach-photo",
        })
          .bindTooltip("Fotoets GPS")
          .addTo(group);
    });
    return () => {
      cancelled = true;
      group?.remove();
    };
  }, [reach, ready]);

  useEffect(() => {
    if (!mapInstance.current) return;

    const map = mapInstance.current;

    if (bufferLayerRef.current) {
      map.removeLayer(bufferLayerRef.current);
      bufferLayerRef.current = null;
    }

    if (activeBuffer === "none" || !bufferDataRef.current) return;

    const geojsonFeature =
      bufferDataRef.current[
        activeBuffer === "100m"
          ? "buffer100m"
          : activeBuffer === "500m"
            ? "buffer500m"
            : "buffer1000m"
      ];

    if (!geojsonFeature) return;

    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || mapInstance.current !== map) return;
      const layer = L.geoJSON(geojsonFeature, {
        style: { ...BUFFER_STYLES[activeBuffer], className: "project-buffer", interactive: false },
      }).addTo(map);
      layer.bringToBack();
      bufferLayerRef.current = layer;
    })();
    return () => {
      cancelled = true;
    };
  }, [activeBuffer, bufferReady, ready]);

  if (!geometry.hasValidGeometry && !geometry.centroid) {
    return (
      <div
        style={{ height }}
        className="rounded-xl border border-dashed flex flex-col items-center justify-center gap-2 bg-muted/20 text-muted-foreground"
      >
        <AlertTriangle className="h-5 w-5 text-amber-400" />
        <p className="text-sm">Ingen geometri registreret</p>
        <p className="text-xs">Upload en GeoJSON-polygon for at aktivere kortvisning</p>
      </div>
    );
  }

  const viewport = (
    <div className="relative rounded-xl overflow-hidden border" style={{ height }}>
      <div ref={mapRef} className="h-full w-full" />

      <div className="absolute top-2 right-2 z-[1000]">
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full shadow-sm ${
            geometry.hasValidGeometry
              ? "bg-white text-emerald-700 border border-emerald-200"
              : "bg-white text-amber-700 border border-amber-200"
          }`}
        >
          <MapPin className="h-3 w-3" />
          {geometry.hasValidGeometry
            ? `Polygon · ${geometry.areaHa != null ? `${geometry.areaHa} ha` : "areal ukendt"}`
            : "Kun centroid"}
        </span>
      </div>

      {bufferError && activeBuffer !== "none" && (
        <span role="alert" className="absolute bottom-16 left-2 z-[1000] bg-white p-2 text-sm">
          Zonen kunne ikke beregnes.
        </span>
      )}
      <div
        role="group"
        aria-label="Bufferzone"
        className="absolute bottom-5 left-2 z-[1000] flex gap-1"
      >
        {(["none", "100m", "500m", "1000m"] as ActiveBuffer[]).map((buf) => (
          <button
            key={buf}
            type="button"
            aria-pressed={activeBuffer === buf}
            onClick={() => setActiveBuffer(buf)}
            className={`min-h-11 text-xs font-medium px-2.5 py-1 rounded-full shadow-sm border transition-colors ${
              activeBuffer === buf
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
            }`}
          >
            {buf === "none" ? "Ingen" : buf === "1000m" ? "1km" : buf}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <>
      {viewport}
      {tileStatus && (
        <p role="status" className="mt-1 text-sm">
          {tileStatus === "missing"
            ? "Baggrundskortet fra OpenStreetMap er utilgængeligt i dette udsnit."
            : "Baggrundskortet fra OpenStreetMap er kun delvist indlæst i dette udsnit."}{" "}
          Projektets egne lag vises uafhængigt af baggrundskortet.
        </p>
      )}
    </>
  );
}
