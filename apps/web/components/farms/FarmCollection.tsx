import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { fieldAttention } from "../../lib/fieldAttention";
import type { Farm, FarmInspectionOverviewItem, FieldBoundary } from "../../lib/types";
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
  | { state: "ready"; attention: number; visited: number; unknown: number; total: number; latestAcquiredAt: string | null };

/** One line per farm card from the cached inspection overview: how many fields to visit, never reading "unknown" as fine. */
function farmSummary(query: { isPending: boolean; isError: boolean; data?: FarmInspectionOverviewItem[] }): FarmSummary {
  if (query.isPending) return { state: "loading" };
  if (query.isError || !query.data) return { state: "error" };
  const attention = query.data.filter((item) => fieldAttention(item) === "attention").length;
  const visited = query.data.filter((item) => fieldAttention(item) === "visited").length;
  const clear = query.data.filter((item) => fieldAttention(item) === "clear").length;
  const latestAcquiredAt = query.data
    .map((item) => item.latest_acquired_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;
  return { state: "ready", attention, visited, unknown: query.data.length - attention - visited - clear, total: query.data.length, latestAcquiredAt };
}

function summaryLine(summary: FarmSummary): { tone: "attention" | "visited" | "clear" | "unknown"; text: string } | null {
  if (summary.state !== "ready") return null;
  if (summary.total === 0) return { tone: "unknown", text: "ยังไม่มีแปลง" };
  if (summary.attention > 0) return { tone: "attention", text: `ควรไปดู ${summary.attention} แปลง` };
  if (summary.unknown > 0) return { tone: "unknown", text: `ยังบอกไม่ได้ ${summary.unknown} แปลง` };
  if (summary.visited > 0) return { tone: "visited", text: `ไปดูแล้ว ${summary.visited} แปลง` };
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

// The same free yearly Sentinel-2 mosaic as the map basemap (EOxCloudless 2025, CC BY-NC-SA 4.0).
const EOX_TILE = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g";
const TILE = 256;
// Room the tiles must cover around the centre: wider than the widest card, taller than the image.
const COVER_X = 260;
const COVER_Y = 90;

function worldPixel([longitude, latitude]: number[], zoom: number): [number, number] {
  const scale = TILE * 2 ** zoom;
  const sin = Math.sin((Math.max(-85, Math.min(85, latitude)) * Math.PI) / 180);
  return [((longitude + 180) / 360) * scale, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale];
}

/**
 * A still of the farm's own saved fields over the basemap: a few tiles around the fields' centre,
 * with every outline drawn on top. Farms without a saved boundary get no picture at all.
 */
function FarmThumbnail({ fields, onShown }: { fields: FieldBoundary[]; onShown: (shown: boolean) => void }) {
  const [failed, setFailed] = useState(false);
  const rings = fields.map((field) => field.geometry?.coordinates?.[0] ?? []).filter((ring) => ring.length >= 3);
  const shown = rings.length > 0 && !failed;
  useEffect(() => {
    onShown(shown);
  }, [onShown, shown]);
  if (!shown) return null;
  const corners = rings.flat().map((point) => worldPixel(point, 0));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const spanX = Math.max(...xs) - Math.min(...xs) || 1e-9;
  const spanY = Math.max(...ys) - Math.min(...ys) || 1e-9;
  // Fit the fields into about 60% of the picture; the mosaic stops at zoom 15.
  const zoom = Math.max(8, Math.min(15, Math.floor(Math.log2(Math.min(220 / spanX, 90 / spanY)))));
  const centre = [
    ((Math.min(...xs) + Math.max(...xs)) / 2) * 2 ** zoom,
    ((Math.min(...ys) + Math.max(...ys)) / 2) * 2 ** zoom
  ];
  const tiles: { x: number; y: number }[] = [];
  for (let y = Math.floor((centre[1] - COVER_Y) / TILE); y <= Math.floor((centre[1] + COVER_Y) / TILE); y += 1) {
    for (let x = Math.floor((centre[0] - COVER_X) / TILE); x <= Math.floor((centre[0] + COVER_X) / TILE); x += 1) {
      tiles.push({ x, y });
    }
  }
  return (
    <div className={styles.thumbImage} aria-hidden="true">
      {tiles.map(({ x, y }) => (
        <img
          key={`${x}-${y}`}
          src={`${EOX_TILE}/${zoom}/${y}/${x}.jpg`}
          alt=""
          width={TILE}
          height={TILE}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          style={{ left: `calc(50% + ${x * TILE - centre[0]}px)`, top: `calc(50% + ${y * TILE - centre[1]}px)` }}
        />
      ))}
      <svg className={styles.thumbOutline} width="1" height="1">
        {rings.map((ring, index) => (
          <polygon
            key={index}
            points={ring.map((point) => worldPixel(point, zoom)).map(([x, y]) => `${x - centre[0]},${y - centre[1]}`).join(" ")}
          />
        ))}
      </svg>
    </div>
  );
}

function FarmCard({
  farm,
  organizationName,
  userId,
  onPicture
}: {
  farm: Farm;
  organizationName?: string;
  userId?: string;
  onPicture: (farmId: string, shown: boolean) => void;
}) {
  // Same cached, read-only endpoint and key as the farm page, scoped to the signed-in user.
  const overview = useQuery({
    queryKey: ["farm-inspection-overview", userId, farm.id],
    queryFn: ({ signal }) => apiFetch<FarmInspectionOverviewItem[]>(`/api/v1/farms/${farm.id}/inspection-overview`, { signal }),
    enabled: Boolean(userId),
    retry: false
  });
  const summary = farmSummary(overview);
  // Boundaries for the picture, only once the overview says the farm has fields (same key as the farm page).
  const fields = useQuery({
    queryKey: ["fields", userId, farm.id],
    queryFn: ({ signal }) => apiFetch<FieldBoundary[]>(`/api/v1/farms/${farm.id}/fields`, { signal }),
    enabled: Boolean(userId) && summary.state === "ready" && summary.total > 0,
    retry: false
  });
  const reportPicture = useCallback((shown: boolean) => onPicture(farm.id, shown), [farm.id, onPicture]);
  return (
    <Link
      href={`/farms/${farm.id}`}
      className={styles.card}
      aria-label={`เปิดดูแปลง ${farm.name}${summaryLine(summary) ? ` · ${summaryLine(summary)!.text}` : ""}`}
    >
      <div className={styles.thumb}>
        {fields.data ? <FarmThumbnail fields={fields.data} onShown={reportPicture} /> : null}
        <FarmStatus summary={summary} />
      </div>
      <div className={styles.body}>
        <h3 className={styles.cardName}>{farm.name}</h3>
        <FarmMetadata farm={farm} organizationName={organizationName} summary={summary} />
        <div className={styles.cardFoot}>
          <span className={styles.openLabel}>
            เปิดดูแปลง
            <span aria-hidden="true">→</span>
          </span>
        </div>
      </div>
    </Link>
  );
}

/** The licence needs the credit to stay reachable; like the map, it opens from an ⓘ on the picture. */
function PictureCredit() {
  return (
    <details className={styles.credit}>
      <summary aria-label="ที่มาของภาพพื้นหลัง"><span aria-hidden="true">i</span></summary>
      <p>
        <a href="https://cloudless.eox.at" target="_blank" rel="noopener noreferrer">EOxCloudless 2025</a>
        {" "}by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025) ·{" "}
        <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-NC-SA 4.0</a>
      </p>
    </details>
  );
}

export function FarmCollection({
  farms,
  organizationNames,
  userId,
  manageableOrganizationIds = [],
  createHref
}: {
  farms: Farm[];
  organizationNames: Record<string, string>;
  userId?: string;
  /** Organizations where this account may rename or delete farms; others see no edit link. */
  manageableOrganizationIds?: string[];
  /** Shown as a last, dashed card for accounts that may create farms. */
  createHref?: string;
}) {
  // Farms whose card shows the basemap picture; those cards carry the licence credit.
  const [pictured, setPictured] = useState<ReadonlySet<string>>(new Set());
  const onPicture = useCallback((farmId: string, shown: boolean) => {
    setPictured((current) => {
      if (current.has(farmId) === shown) return current;
      const next = new Set(current);
      if (shown) next.add(farmId);
      else next.delete(farmId);
      return next;
    });
  }, []);
  return (
    <section className={styles.collection} aria-labelledby="farm-collection-heading">
      <h2 id="farm-collection-heading" className={styles.visuallyHidden}>
        รายการแปลง
      </h2>

      <ul className={styles.cards} aria-label="รายการแปลง">
        {farms.map((farm) => (
          <li key={farm.id}>
            <FarmCard farm={farm} organizationName={organizationNames[farm.organization_id]} userId={userId} onPicture={onPicture} />
            {manageableOrganizationIds.includes(farm.organization_id) ? (
              <Link href={`/farms/${farm.id}/settings`} className={styles.manage} aria-label={`แก้ไขพื้นที่ ${farm.name}`}>
                แก้ไข
              </Link>
            ) : null}
            {pictured.has(farm.id) ? <PictureCredit /> : null}
          </li>
        ))}
        {createHref ? (
          <li className={styles.createItem}>
            <Link href={createHref} className={styles.create}>
              <span aria-hidden="true" className={styles.createPlus}>+</span>
              สร้างแปลงใหม่
              <small>สำหรับแปลงที่อยู่คนละที่กับแปลงเดิม</small>
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
