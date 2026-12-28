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
