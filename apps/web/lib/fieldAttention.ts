import type { FarmInspectionOverviewItem, GeoJsonMultiPolygon, GeoJsonPolygon } from "./types";

/**
 * How urgently a field asks for a visit, derived only from the server's inspection status.
 * Insufficient or missing evidence never maps to "attention".
 */
export type FieldAttention = "attention" | "clear" | "insufficient" | "awaiting" | "pending";

export function fieldAttention(item: FarmInspectionOverviewItem | undefined): FieldAttention {
  if (!item) return "pending";
  switch (item.status) {
    case "NEEDS_INSPECTION":
      return "attention";
    case "MEASURED":
      return "clear";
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
      return item.changed_area_rai === null ? "ควรไปดู" : `ควรไปดู · ${item.changed_area_rai.toFixed(2)} ไร่`;
    case "MEASURED":
      return "ยังไม่ต้องไปดู";
    case "NOT_ASSESSABLE":
      return "ข้อมูลยังไม่พอ";
    case "FIRST_OBSERVATION":
      return "รอข้อมูลเปรียบเทียบ";
    case "NO_ANALYSIS":
      return "รอข้อมูล";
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
 * Purely positional: the share of the field's bounding box the part's vertex centre falls in.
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
    const outer = polygon[0] ?? [];
    const points = outer.length > 1 ? outer.slice(0, -1) : outer;
    if (!points.length) continue;
    const cx = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const cy = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    const dx = (cx - minX) / width - 0.5;
    const dy = (cy - minY) / height - 0.5;
    const ns = dy > 0.17 ? "n" : dy < -0.17 ? "s" : "";
    const ew = dx > 0.17 ? "e" : dx < -0.17 ? "w" : "";
    const label = SIDE[(ns + ew || "c") as keyof typeof SIDE];
    if (!places.includes(label)) places.push(label);
  }
  return places;
}
