import type { FarmInspectionOverviewItem, GeoJsonMultiPolygon, GeoJsonPolygon } from "./types";

/**
 * How urgently a field asks for a visit, derived only from the server's inspection status.
 * Insufficient or missing evidence never maps to "attention". "visited" is a person's own mark on a
 * flagged field: it leaves the visit order, but it is never reported as normal.
 */
export type FieldAttention = "attention" | "visited" | "clear" | "insufficient" | "awaiting" | "pending";

export function fieldAttention(item: FarmInspectionOverviewItem | undefined): FieldAttention {
  if (!item) return "pending";
  switch (item.status) {
    case "NEEDS_INSPECTION":
      return item.visited_at ? "visited" : "attention";
    case "MEASURED":
      return "clear";
    case "AWAITING_CONFIRMATION":
    case "NOT_ASSESSABLE":
      return "insufficient";
    case "FIRST_OBSERVATION":
    case "NO_ANALYSIS":
      return "awaiting";
  }
}

export function fieldAttentionLabel(item: FarmInspectionOverviewItem | undefined): string {
  if (!item) return "กำลังอ่านผล…";
  switch (item.status) {
    case "NEEDS_INSPECTION":
      return item.visited_at ? "ไปดูแล้ว" : "ควรไปดู";
    case "AWAITING_CONFIRMATION":
      return "รอภาพยืนยัน";
    case "MEASURED":
      return "ยังไม่ต้องไป";
    case "NOT_ASSESSABLE":
      return "ยังบอกไม่ได้";
    case "FIRST_OBSERVATION":
      return "เพิ่งวัดได้ครั้งแรก";
    case "NO_ANALYSIS":
      return "ยังไม่มีผลวัด";
  }
}

function nameKey(name: string): string {
  return name.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("th-TH");
}

/** Ids of fields whose name matches another field in the same list. */
export function duplicateNameFieldIds(fields: readonly { id: string; name: string }[]): Set<string> {
  const byName = new Map<string, string[]>();
  for (const field of fields) {
    const key = nameKey(field.name);
    byName.set(key, [...(byName.get(key) ?? []), field.id]);
  }
  return new Set([...byName.values()].filter((ids) => ids.length > 1).flat());
}

const SIDE = {
  "n": "ด้านเหนือ", "s": "ด้านใต้", "e": "ด้านตะวันออก", "w": "ด้านตะวันตก",
  "ne": "มุมตะวันออกเฉียงเหนือ", "nw": "มุมตะวันตกเฉียงเหนือ",
  "se": "มุมตะวันออกเฉียงใต้", "sw": "มุมตะวันตกเฉียงใต้", "c": "กลางแปลง"
} as const;

/**
 * Where each part of a changed-area polygon sits inside its field, in plain words.
 * Purely positional: the share of the field's bounding box the part's interior point falls in.
 * It never describes size or cause.
 */
export function zonePlacement(field: GeoJsonPolygon, zone: GeoJsonMultiPolygon): string[] {
  const ring = field.coordinates[0] ?? [];
  if (!ring.length) return [];
  const xs = ring.map((point) => point[0]);
  const ys = ring.map((point) => point[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const width = maxX - minX;
  const height = maxY - minY;
  if (!(width > 0 && height > 0)) return [];
  const places: string[] = [];
  for (const polygon of zone.coordinates) {
    const point = interiorPoint(polygon);
    if (!point) continue;
    const [cx, cy] = point;
    const dx = (cx - minX) / width - 0.5;
    const dy = (cy - minY) / height - 0.5;
    const ns = dy > 0.17 ? "n" : dy < -0.17 ? "s" : "";
    const ew = dx > 0.17 ? "e" : dx < -0.17 ? "w" : "";
    const label = SIDE[(ns + ew || "c") as keyof typeof SIDE];
    if (!places.includes(label)) places.push(label);
  }
  return places;
}

/** A server-measured area in words a farmer reads at a glance: one decimal, never "0.0". */
export function friendlyRai(rai: number): string {
  return rai < 0.05 ? "ไม่ถึง 0.1 ไร่" : `ประมาณ ${rai.toFixed(1)} ไร่`;
}

/** A field's own size for reading at a glance; the exact server figure stays in the details. */
export function fieldRai(areaRai: string): string {
  const rai = Number(areaRai);
  if (!Number.isFinite(rai)) return `${areaRai} ไร่`;
  return rai < 0.05 ? "ไม่ถึง 0.1 ไร่" : `${rai.toFixed(1)} ไร่`;
}

/**
 * Whether the changed area is so much of the field that naming one spot would mislead.
 * Null means it is only a part, or that the sizes are not known.
 */
export function wholeFieldExtent(changedRai: number | null, areaRai: string): "ทั้งแปลง" | "เกือบทั้งแปลง" | null {
  const total = Number(areaRai);
  if (changedRai === null || !(total > 0)) return null;
  const share = changedRai / total;
  return share >= 0.99 ? "ทั้งแปลง" : share >= 0.9 ? "เกือบทั้งแปลง" : null;
}

/** How much of the field the drop covers, in words; null when the sizes are not known. */
export function changedShare(changedRai: number | null, areaRai: string): string | null {
  const whole = wholeFieldExtent(changedRai, areaRai);
  if (whole) return whole;
  if (changedRai === null) return null;
  const share = changedRai / Number(areaRai);
  return share >= 0.4 && share <= 0.6 ? "ประมาณครึ่งแปลง" : `${friendlyRai(changedRai)} จากทั้งหมด ${fieldRai(areaRai)}`;
}

/** The headline for a field to visit: it names the place when the server's zone gives one. */
export function visitHeadline(extent: string | null, places: readonly string[]): string {
  if (extent) return `ไปดู${extent}`;
  if (!places.length) return "ควรไปดูแปลงนี้";
  if (places.length > 2) return `ไปดู ${places.length} จุดในแปลง`;
  const last = places[places.length - 1];
  return `ไปดู${places.join("และ")}${last === "กลางแปลง" ? "" : "ของแปลง"}`;
}

/** Even-odd test against every ring of one polygon, so a point in a hole is outside. */
export function insidePolygon(point: readonly number[], polygon: readonly (readonly (readonly number[])[])[]): boolean {
  const [x, y] = point;
  let inside = false;
  for (const ring of polygon) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** The outer ring's southernmost corner: a name hung below it never covers the field. */
export function lowestPoint(polygon: readonly (readonly (readonly number[])[])[]): [number, number] | null {
  const [first, ...rest] = polygon[0] ?? [];
  if (!first) return null;
  const low = rest.reduce((lowest, point) => (point[1] < lowest[1] ? point : lowest), first);
  return [low[0], low[1]];
}

/**
 * A point that lies inside one polygon part (outer ring plus holes): the vertex mean of the outer
 * ring (closing vertex excluded) when that is inside, otherwise the middle of the widest inside run
 * along horizontal scan lines. A concave or holed part therefore never gets a point outside it.
 */
export function interiorPoint(polygon: readonly (readonly (readonly number[])[])[]): [number, number] | null {
  const outer = polygon[0] ?? [];
  const points = outer.length > 1 ? outer.slice(0, -1) : outer;
  if (points.length < 3) return null;
  const mean: [number, number] = [
    points.reduce((sum, point) => sum + point[0], 0) / points.length,
    points.reduce((sum, point) => sum + point[1], 0) / points.length
  ];
  if (insidePolygon(mean, polygon)) return mean;
  const ys = points.map((point) => point[1]);
  const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
  if (!(maxY > minY)) return null;
  let best: [number, number] | null = null;
  let bestWidth = 0;
  const lines = 32;
  for (let step = 0; step < lines; step += 1) {
    const y = minY + ((maxY - minY) * (step + 0.5)) / lines;
    const crossings: number[] = [];
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y)) crossings.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
      }
    }
    crossings.sort((left, right) => left - right);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const width = crossings[k + 1] - crossings[k];
      if (width > bestWidth) {
        bestWidth = width;
        best = [(crossings[k] + crossings[k + 1]) / 2, y];
      }
    }
  }
  return best;
}
