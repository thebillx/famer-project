import { useQueries } from "@tanstack/react-query";
import { apiFetch } from "./api";
import { fieldAttention } from "./fieldAttention";
import type { Farm, FarmInspectionOverviewItem } from "./types";

export type AreaTone = "attention" | "visited" | "clear" | "unknown";
export type AreaSummary = { tone: AreaTone; text: string; attention: number };

/** One line for a whole area. A field that cannot be assessed never counts as fine (ADR-0010). */
export function areaSummary(items: readonly FarmInspectionOverviewItem[]): AreaSummary {
  const total = items.length;
  const count = (value: string) => items.filter((item) => fieldAttention(item) === value).length;
  const [attention, visited, clear] = [count("attention"), count("visited"), count("clear")];
  const unknown = total - attention - visited - clear;
  if (total === 0) return { tone: "unknown", text: "ยังไม่มีแปลง", attention };
  if (attention) return { tone: "attention", text: `ควรไปดู ${attention} จาก ${total} แปลง`, attention };
  const first = items.filter((item) => item.status === "FIRST_OBSERVATION").length;
  if (unknown && unknown === first) return { tone: "unknown", text: `เพิ่งวัดได้ครั้งแรก ${first} จาก ${total} แปลง`, attention };
  const unconfirmed = items.filter((item) => item.status === "AWAITING_CONFIRMATION").length;
  if (unknown && unknown === unconfirmed) return { tone: "unknown", text: `รอภาพยืนยัน ${unconfirmed} จาก ${total} แปลง`, attention };
  if (unknown) return { tone: "unknown", text: `ยังบอกไม่ได้ ${unknown} จาก ${total} แปลง`, attention };
  if (visited) return { tone: "visited", text: "ไปดูครบแล้ว", attention };
  return { tone: "clear", text: total === 1 ? "ยังไม่ต้องไป" : `ยังไม่ต้องไป ทั้ง ${total} แปลง`, attention };
}

export type AreaStatus = { farm: Farm; summary: AreaSummary | null; settled: boolean; error: unknown };

/** The saved answer of every area, read from the server's cache: no satellite request is made. */
export function useAreaStatuses(userId: string | undefined, farms: readonly Farm[]): AreaStatus[] {
  const overviews = useQueries({
    queries: farms.map((farm) => ({
      queryKey: ["farm-inspection-overview", userId, farm.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiFetch<FarmInspectionOverviewItem[]>(`/api/v1/farms/${farm.id}/inspection-overview`, { signal }),
      enabled: Boolean(userId),
      retry: false
    }))
  });
  return farms.map((farm, index) => ({
    farm,
    summary: overviews[index]?.data ? areaSummary(overviews[index].data) : null,
    settled: !overviews[index]?.isPending,
    error: overviews[index]?.error
  }));
}

/** The area to open first: the most fields to visit, then one that has fields, then the saved order. */
export function firstArea(areas: readonly AreaStatus[]): Farm | undefined {
  const rank = (area: AreaStatus) => (area.summary?.attention ? 1000 + area.summary.attention : area.summary?.text === "ยังไม่มีแปลง" ? 0 : 1);
  return [...areas].sort((left, right) => rank(right) - rank(left))[0]?.farm;
}
