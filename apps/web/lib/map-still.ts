import type { Map } from "maplibre-gl";

export type MapStill = { src: string; width: number };

let kept: MapStill | null = null;

/** Keep what this map shows, so the next page can open on it while its own map loads. */
export function keepMapStill(map: Map) {
  try {
    // The drawing is only readable right after it is made.
    map.redraw();
    kept = { src: map.getCanvas().toDataURL("image/jpeg", 0.85), width: map.getContainer().clientWidth };
  } catch {
    kept = null; // The next page then waits on its plain dark ground.
  }
}

export const readMapStill = () => kept;
export const dropMapStill = () => { kept = null; };
