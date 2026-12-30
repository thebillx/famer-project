import type { GeoJsonPolygon } from "./types";

/** What one satellite measurement covers, about 5 x 5 km. The API refuses more (field_geometry.py). */
const CELL_DEGREES = 0.00009;
const MAX_CELLS = 512 * 512;

export function fieldTooLarge(geometry: GeoJsonPolygon | null): boolean {
  const ring = geometry?.coordinates[0];
  if (!ring?.length) return false;
  const cells = (axis: 0 | 1) => {
    const values = ring.map((position) => position[axis]);
    return Math.ceil((Math.max(...values) - Math.min(...values)) / CELL_DEGREES);
  };
  return cells(0) * cells(1) > MAX_CELLS;
}

/** Past this a drawn outline is more often a map left zoomed out than one field, so the page asks. */
export const LARGE_FIELD_RAI = 100;

/** About how large a drawn outline is, to read while drawing. The server measures the saved field. */
export function approximateRai(geometry: GeoJsonPolygon): number {
  const ring = geometry.coordinates[0] ?? [];
  if (ring.length < 4) return 0;
  const [originLon, originLat] = ring[0];
  const metres = 111_320;
  const east = metres * Math.cos((originLat * Math.PI) / 180);
  let twice = 0;
  for (let index = 0; index + 1 < ring.length; index += 1) {
    const [x1, y1] = [(ring[index][0] - originLon) * east, (ring[index][1] - originLat) * metres];
    const [x2, y2] = [(ring[index + 1][0] - originLon) * east, (ring[index + 1][1] - originLat) * metres];
    twice += x1 * y2 - x2 * y1;
  }
  return Math.abs(twice) / 2 / 1600;
}

/** The first "แปลง N" that no field of the area uses yet. */
export function nextFieldName(fields: readonly { name: string }[]): string {
  const taken = new Set(fields.map((field) => field.name.replace(/\s+/g, " ").trim()));
  let number = 1;
  while (taken.has(`แปลง ${number}`)) number += 1;
  return `แปลง ${number}`;
}
