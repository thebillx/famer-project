import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../lib/api";
import { fieldAttention } from "../../lib/fieldAttention";
import type { Farm, FarmInspectionOverviewItem } from "../../lib/types";
import styles from "./FarmCollection.module.css";

const thaiDate = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC"
});

type FarmSummary =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; attention: number; unknown: number; total: number; latestAcquiredAt: string | null };

/** One line per farm card from the cached inspection overview: how many fields to visit, never reading "unknown" as fine. */
function farmSummary(query: { isPending: boolean; isError: boolean; data?: FarmInspectionOverviewItem[] }): FarmSummary {
  if (query.isPending) return { state: "loading" };
  if (query.isError || !query.data) return { state: "error" };
  const attention = query.data.filter((item) => fieldAttention(item) === "attention").length;
  const clear = query.data.filter((item) => fieldAttention(item) === "clear").length;
  const latestAcquiredAt = query.data
    .map((item) => item.latest_acquired_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;
  return { state: "ready", attention, unknown: query.data.length - attention - clear, total: query.data.length, latestAcquiredAt };
}

function summaryLine(summary: FarmSummary): { tone: "attention" | "clear" | "unknown"; text: string } | null {
  if (summary.state !== "ready") return null;
  if (summary.total === 0) return { tone: "unknown", text: "ยังไม่มีแปลง" };
  if (summary.attention > 0) return { tone: "attention", text: `ควรไปดู ${summary.attention} แปลง` };
  if (summary.unknown > 0) return { tone: "unknown", text: `ยังบอกไม่ได้ ${summary.unknown} แปลง` };
  return { tone: "clear", text: "ยังไม่ต้องไปดู" };
}

function dateLabel(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "ไม่พบวันที่" : thaiDate.format(parsed);
}

function FarmStatus({ summary }: { summary: FarmSummary }) {
  if (summary.state === "loading") {
    return <p className={styles.status} aria-busy="true"><span className={`${styles.statusSkeleton} as-skeleton`} aria-hidden="true" /><span className={styles.visuallyHidden}>กำลังอ่านสถานะแปลง</span></p>;
  }
  if (summary.state === "error") return <p className={styles.status} data-tone="unknown">ยังอ่านสถานะแปลงไม่ได้</p>;
  const line = summaryLine(summary);
  return line ? <p className={styles.status} data-tone={line.tone}>{line.text}</p> : null;
}

function FarmMetadata({ farm, organizationName, summary }: { farm: Farm; organizationName?: string; summary: FarmSummary }) {
  return (
    <dl className={styles.metadata}>
      <div>
        <dt>จังหวัด</dt>
        <dd>{farm.province ?? "ยังไม่ได้ระบุ"}</dd>
      </div>
      <div>
        <dt>องค์กร</dt>
        <dd>{organizationName ?? "ยังไม่พบชื่อองค์กร"}</dd>
      </div>
      <div>
        <dt>ภาพดาวเทียมล่าสุด</dt>
        <dd>
          {summary.state === "ready" && summary.latestAcquiredAt
            ? <time dateTime={summary.latestAcquiredAt}>{dateLabel(summary.latestAcquiredAt)}</time>
            : summary.state === "loading" ? "…" : summary.state === "error" ? "—" : "ยังไม่มีภาพ"}
        </dd>
      </div>
    </dl>
  );
}

function FarmCard({ farm, organizationName, userId }: { farm: Farm; organizationName?: string; userId?: string }) {
  // Same cached, read-only endpoint and key as the farm page, scoped to the signed-in user.
  const overview = useQuery({
    queryKey: ["farm-inspection-overview", userId, farm.id],
    queryFn: ({ signal }) => apiFetch<FarmInspectionOverviewItem[]>(`/api/v1/farms/${farm.id}/inspection-overview`, { signal }),
    enabled: Boolean(userId),
    retry: false
  });
  const summary = farmSummary(overview);
  return (
    <Link
      href={`/farms/${farm.id}`}
      className={styles.card}
      aria-label={`เปิดฟาร์ม ${farm.name}${summaryLine(summary) ? ` · ${summaryLine(summary)!.text}` : ""}`}
    >
      <div className={styles.cardTopline}>
        <FarmStatus summary={summary} />
        <span className={styles.openLabel}>
          เปิดฟาร์ม
          <span aria-hidden="true">→</span>
        </span>
      </div>
      <h3 className={styles.cardName}>{farm.name}</h3>
      <FarmMetadata farm={farm} organizationName={organizationName} summary={summary} />
    </Link>
  );
}

export function FarmCollection({
  farms,
  organizationNames,
  userId,
  manageableOrganizationIds = []
}: {
  farms: Farm[];
  organizationNames: Record<string, string>;
  userId?: string;
  /** Organizations where this account may rename or delete farms; others see no edit link. */
  manageableOrganizationIds?: string[];
}) {
  return (
    <section className={styles.collection} aria-labelledby="farm-collection-heading">
      <h2 id="farm-collection-heading" className={styles.visuallyHidden}>
        รายการฟาร์ม
      </h2>

      <ul className={styles.cards} aria-label="รายการฟาร์ม">
        {farms.map((farm) => (
          <li key={farm.id}>
            <FarmCard farm={farm} organizationName={organizationNames[farm.organization_id]} userId={userId} />
            {manageableOrganizationIds.includes(farm.organization_id) ? (
              <Link href={`/farms/${farm.id}/settings`} className={styles.manage} aria-label={`แก้ไขฟาร์ม ${farm.name}`}>
                แก้ไขฟาร์ม
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
