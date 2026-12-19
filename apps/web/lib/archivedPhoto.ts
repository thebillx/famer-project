import archive from "../public/product/mae-hia/manifest.json";
import type { PreviewBounds } from "./api";
import type { GeoJsonPolygon } from "./types";

/** A real Sentinel-2 photo shipped with the app, so showing it asks no provider for anything. */
export type ArchivedPhoto = { url: string; bounds: PreviewBounds; date: string };

/** Said under the archived NDVI values. */
export const ARCHIVE_NDVI_NOTE = `ค่า NDVI จาก Sentinel-2 เก็บไว้เป็นตัวอย่าง · 1 จุด = 10 ม. · ${archive.attribution}`;
/** Said next to the archived photos, and next to the values measured from the same scenes. */
export const ARCHIVE_NOTE = `ภาพจริงจาก Sentinel-2 เก็บไว้เป็นตัวอย่าง · 1 จุด = 10 ม. · ${archive.attribution}`;

// The archive describes exactly this one field. A shifted parcel, or a polygon
// with a hole, must not inherit its measurements. GeoJSON rings may start at any vertex.
export function matchesMaeHiaWindow(geometry: GeoJsonPolygon) {
  const [ring] = geometry.coordinates;
  const expected = archive.geometry.coordinates[0].slice(0, -1);
  if (geometry.coordinates.length !== 1 || ring.length !== expected.length + 1) return false;
  const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1];
  if (!same(ring[0], ring[ring.length - 1])) return false;
  const start = expected.findIndex((point) => same(point, ring[0]));
  if (start < 0) return false;
  return [1, -1].some((step) => expected.every((_, i) =>
    same(ring[i], expected[(start + step * i + expected.length) % expected.length])));
}

/**
 * The photo's lon/lat edges: west, south, east, north. The photo is north-up in UTM; over its
 * 1.1 km the tilt against lon/lat is well under one pixel.
 */
const PHOTO_BOUNDS = archive.context.bounds as PreviewBounds;

/** The archived photo of this exact window on this exact UTC date, or null. */
export function archivedPhoto(geometry: GeoJsonPolygon, acquiredAt: string | null | undefined): ArchivedPhoto | null {
  if (!acquiredAt || Number.isNaN(Date.parse(acquiredAt)) || !matchesMaeHiaWindow(geometry)) return null;
  const date = new Date(acquiredAt).toISOString().slice(0, 10);
  const found = archive.observations.find((observation) => observation.date === date);
  return found ? { url: found.image, bounds: PHOTO_BOUNDS, date } : null;
}

/** A 600 m square around the field, like the preview API's smallest context frame. */
export function contextFrame(geometry: GeoJsonPolygon): PreviewBounds {
  const ring = geometry.coordinates[0];
  const xs = ring.map(([x]) => x);
  const ys = ring.map(([, y]) => y);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const halfLat = 300 / 110_540;
  const halfLon = 300 / (111_320 * Math.cos((y * Math.PI) / 180));
  return [x - halfLon, y - halfLat, x + halfLon, y + halfLat];
}
