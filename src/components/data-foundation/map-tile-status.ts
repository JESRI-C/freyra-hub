import type { Map as LeafletMap, TileEvent, TileLayer } from "leaflet";

export type TileStatus = "missing" | "partial" | null;

// Leaflet retains a buffer outside the viewport. Only report visible tiles
// of the current zoom, never failures from a previously visited location.
export function watchMapTiles(
  map: LeafletMap,
  layer: TileLayer,
  report: (status: TileStatus) => void,
) {
  const tiles = new Map<HTMLElement, TileEvent["coords"]>();
  let disposed = false;
  function check() {
    if (disposed || layer.isLoading()) return;
    const { min, max } = map.getPixelBounds();
    if (!min || !max) return;
    const size = layer.getTileSize();
    let shown = 0,
      failed = 0;
    for (const [tile, { x, y, z }] of tiles) {
      if (
        z !== map.getZoom() ||
        (x + 1) * size.x <= min.x ||
        x * size.x >= max.x ||
        (y + 1) * size.y <= min.y ||
        y * size.y >= max.y
      )
        continue;
      if (!(tile instanceof HTMLImageElement) || !tile.complete) continue;
      if (tile.naturalWidth) shown++;
      else failed++;
    }
    report(failed ? (shown ? "partial" : "missing") : null);
  }
  function track({ tile, coords }: TileEvent) {
    tiles.set(tile, coords);
  }
  function forget({ tile }: TileEvent) {
    tiles.delete(tile);
  }
  layer.on("tileloadstart", track);
  layer.on("tileunload", forget);
  layer.on("load", check);
  map.on("moveend", check);
  return () => {
    disposed = true;
    map.off("moveend", check);
    layer.off("load", check);
    layer.off("tileloadstart", track);
    layer.off("tileunload", forget);
    tiles.clear();
  };
}
