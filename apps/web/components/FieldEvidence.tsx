"use client";

import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { ApiError, apiFetch, apiFetchBlob, isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE } from "../lib/api";
import { ARCHIVE_NDVI_NOTE, archivedPhoto } from "../lib/archivedPhoto";
import { fieldRai } from "../lib/fieldAttention";
import { imageDate } from "../lib/imageDate";
import type {
  FarmInspectionOverviewItem, FieldBoundary, FieldChange, GeoJsonMultiPolygon, Observation, ObservationNdviSummary, ObservationRaster
} from "../lib/types";
import styles from "./field-evidence.module.css";
import { mapWorkspaceStyles } from "./MapWorkspaceShell";
import { SatelliteStatusCard } from "./SatelliteStatusCard";
import { TrueColourPair, type PairImagery } from "./TrueColourPair";

const ANALYSIS_VERSION = "agriscope-ndvi-summary-v1+agriscope-ndvi-raster-v1";
const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);
const MAX_DATES = 8;

/** The image itself does not show the field well enough: trying the same one again would not help. */
export const unmeasurable = (error: unknown): boolean =>
  error instanceof ApiError && (error.code === "satellite_insufficient_quality" || error.code === "satellite_no_data");

/** Two decimals, or three when the change is too small for two: a real change never reads as 0.00. */
const digits = (delta: number) => (Math.abs(delta) < 0.01 ? 3 : 2);

function deltaText(delta: number): string {
  const shown = Math.abs(delta).toFixed(digits(delta));
  return Number(shown) === 0 ? shown : `${delta > 0 ? "+" : "−"}${shown}`;
}

function mismatch(): never {
  throw new ApiError("ข้อมูลตอบกลับไม่ตรงกับภาพที่ร้องขอ", { status: null, code: "invalid_response", requestId: null });
}

function sameObservation(result: ObservationNdviSummary | ObservationRaster, observation: Observation): boolean {
  return result.field_id === observation.field_id
    && result.observation_id === observation.observation_id
    && Date.parse(result.acquired_at) === Date.parse(observation.acquired_at)
    && result.geometry_hash === observation.geometry_hash
    && result.algorithm_version === ANALYSIS_VERSION;
}

type Measured = { summary: ObservationNdviSummary; raster: ObservationRaster; image: Blob };

/**
 * One date's measured greenness. Reading a measured date is a cache read; a date that was never
 * measured costs satellite quota, so callers run it only after the person saves the field or asks.
 */
export function measuredQuery(queryClient: QueryClient, identityId: string, observation: Observation | undefined) {
  return queryOptions({
    queryKey: ["observation-analysis", identityId, observation?.field_id, observation?.observation_id, observation?.geometry_hash],
    queryFn: async ({ signal }): Promise<Measured> => {
      const target = observation!;
      const base = `/api/v1/fields/${target.field_id}/observations/${target.observation_id}`;
      const summary = await apiFetch<ObservationNdviSummary>(`${base}/ndvi-summary`, { signal });
      if (!sameObservation(summary, target)) mismatch();
      const raster = await apiFetch<ObservationRaster>(`${base}/ndvi-raster`, { signal });
      if (!sameObservation(raster, target)) mismatch();
      const image = await apiFetchBlob(`${base}/ndvi-raster/image`, { signal });
      if (!target.analysis_ready) {
        // A first measurement can change the field's answer, so the list is read again.
        queryClient.setQueryData<Observation[]>(["observations", identityId, target.field_id], (items) => items?.map((item) =>
          item.observation_id === target.observation_id ? { ...item, analysis_ready: true } : item));
        void queryClient.invalidateQueries({ queryKey: ["farm-inspection-overview", identityId] });
      }
      return { summary, raster, image };
    },
    retry: false,
    staleTime: Infinity
  });
}

function useMeasured(identityId: string, observation: Observation | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...measuredQuery(queryClient, identityId, observation),
    enabled: enabled && Boolean(observation?.analysis_eligible)
  });
  const blob = query.data?.image;
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
      setUrl(undefined);
    };
  }, [blob]);
  return { query, url: blob ? url : undefined };
}

/** Rings as SVG path data in a metre-like plane: longitude scaled by cos(latitude), latitude flipped. */
function ringsPath(rings: number[][][], x: (lon: number) => number, y: (lat: number) => number) {
  return rings.map((ring) => `${ring.map(([lon, lat], index) => `${index ? "L" : "M"}${x(lon)} ${y(lat)}`).join("")}Z`).join("");
}

function DatePanel({ label, field, observation, measured, wanted, decrease }: {
  label: string;
  field: FieldBoundary;
  observation: Observation;
  measured: ReturnType<typeof useMeasured>;
  /** False while this date waits for the person to ask for its first measurement. */
  wanted: boolean;
  decrease?: GeoJsonMultiPolygon | null;
}) {
  const clipId = useId();
  const [broken, setBroken] = useState(false);
  const { query, url } = measured;
  useEffect(() => setBroken(false), [url]);
  const ring = field.geometry.coordinates[0] ?? [];
  const xs = ring.map(([x]) => x);
  const ys = ring.map(([, y]) => y);
  const [west, south, east, north] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // Safari draws nothing in a box a fraction of a degree wide, so the longer side becomes 1000 units.
  const shrink = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const unit = 1000 / Math.max((east - west) * shrink, north - south);
  const x = (lon: number) => (lon - west) * shrink * unit;
  const y = (lat: number) => (north - lat) * unit;
  const outline = ringsPath(field.geometry.coordinates, x, y);
  const caption = `${label} ${imageDate(observation.acquired_at)}`;
  const bounds = query.data?.raster.bounds;
  const failed = query.isError || broken;
  return (
    <figure className={styles.panel} aria-label={caption}>
      <figcaption>{caption}</figcaption>
      <div className={styles.frame}>
        {url && bounds && !failed ? (
          <svg viewBox={`0 0 ${x(east)} ${y(south)}`} role="img" aria-label={`ความเขียวของแปลง ${field.name} ${caption}`}>
            <defs><clipPath id={clipId}><path clipRule="evenodd" d={outline} /></clipPath></defs>
            <image
              href={url}
              x={x(bounds[0])}
              y={y(bounds[3])}
              width={x(bounds[2]) - x(bounds[0])}
              height={y(bounds[1]) - y(bounds[3])}
              preserveAspectRatio="none"
              clipPath={`url(#${clipId})`}
              onError={() => setBroken(true)}
            />
            <path d={outline} fillRule="evenodd" className={styles.outline} />
            {decrease?.coordinates.map((polygon, index) => (
              <path key={index} d={ringsPath(polygon, x, y)} fillRule="evenodd" className={styles.decrease} data-testid="ndvi-decrease-area" />
            ))}
          </svg>
        ) : unmeasurable(query.error) ? (
          <p className={styles.state}>ภาพวันนี้เห็นแปลงไม่ชัด วัดไม่ได้</p>
        ) : failed ? (
          <p className={styles.state} role="alert">{isQuotaExhausted(query.error) ? QUOTA_EXHAUSTED_MESSAGE : "โหลดภาพไม่สำเร็จ"}</p>
        ) : !observation.analysis_eligible ? (
          <p className={styles.state}>ภาพวันนี้ใช้วัดไม่ได้</p>
        ) : !wanted ? (
          <p className={styles.state}>ยังไม่ได้วัดภาพนี้</p>
        ) : (
          <div role="status"><span className="sr-only">กำลังโหลดภาพ {caption}</span><i className={`${styles.skeleton} as-skeleton`} aria-hidden="true" /></div>
        )}
      </div>
    </figure>
  );
}

function useReportAuth(errors: unknown[], onTerminalAuth: () => void) {
  const expired = errors.some((error) => error instanceof ApiError && AUTH_FAILURES.has(error.code));
  useEffect(() => {
    if (expired) onTerminalAuth();
  }, [expired, onTerminalAuth]);
}

function useObservations(identityId: string, fieldId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["observations", identityId, fieldId],
    queryFn: async ({ signal }) => {
      const items = await apiFetch<Observation[]>(`/api/v1/fields/${fieldId}/observations`, { signal });
      if (items.some((item) => item.field_id !== fieldId)) mismatch();
      return items;
    },
    enabled,
    retry: false
  });
}

type Shared = { field: FieldBoundary; identityId: string; item: FarmInspectionOverviewItem | undefined; onTerminalAuth: () => void };

/** The evidence for "go and look": the two dates behind the answer, with the drop drawn on the latest. */
export function AnswerPair({ field, identityId, item, zone, onTerminalAuth }: Shared & { zone: GeoJsonMultiPolygon | null }) {
  const history = useObservations(identityId, field.id, true);
  const before = history.data?.find((entry) => entry.observation_id === item?.previous_observation_id);
  const after = history.data?.find((entry) => entry.observation_id === item?.latest_observation_id);
  const beforeMeasured = useMeasured(identityId, before, Boolean(before?.analysis_ready));
  const afterMeasured = useMeasured(identityId, after, Boolean(after?.analysis_ready));
  useReportAuth([history.error, beforeMeasured.query.error, afterMeasured.query.error], onTerminalAuth);
  const failed = [history, beforeMeasured.query, afterMeasured.query].filter((query) => query.isError);
  return (
    <section className={styles.pairBlock} aria-label="ภาพเทียบสองวัน">
      <h4>เทียบให้ดู</h4>
      {before && after ? (
        <div className={styles.pair}>
          <DatePanel label="ครั้งก่อน" field={field} observation={before} measured={beforeMeasured} wanted={before.analysis_ready} />
          <DatePanel label="ล่าสุด" field={field} observation={after} measured={afterMeasured} wanted={after.analysis_ready} decrease={zone} />
        </div>
      ) : (
        <p className={styles.note} role={history.isPending ? "status" : "alert"}>{history.isPending ? "กำลังโหลดภาพ…" : "ยังโหลดภาพเทียบไม่ได้"}</p>
      )}
      {failed.length ? (
        <button type="button" className={styles.action} onClick={() => failed.forEach((query) => void query.refetch())}>ลองโหลดภาพอีกครั้ง</button>
      ) : null}
    </section>
  );
}

function dateState(item: Observation): string {
  if (item.status === "POOR_QUALITY") return "เมฆมาก";
  if (item.status === "UNAVAILABLE" || !item.analysis_eligible) return "ใช้ไม่ได้";
  return item.analysis_ready ? "วัดแล้ว" : "ยังไม่ได้วัด";
}

export function unusableNote(item: Observation): string | null {
  if (item.status === "POOR_QUALITY") {
    return `ภาพ ${imageDate(item.acquired_at)} มีเมฆมาก${item.cloud_percent === null ? "" : ` (${Math.round(item.cloud_percent)}%)`} จึงวัดความเขียวไม่ได้`;
  }
  if (item.status === "UNAVAILABLE") return `ภาพ ${imageDate(item.acquired_at)} ยังไม่พร้อมใช้`;
  return item.analysis_eligible ? null : `ภาพ ${imageDate(item.acquired_at)} ใช้วัดความเขียวไม่ได้`;
}

/** Older dates, the numbers and the real photos: for people who want to check for themselves. */
function History({ field, identityId, item, pairShownAbove, onTerminalAuth }: Shared & { pairShownAbove: boolean }) {
  const queryClient = useQueryClient();
  const history = useObservations(identityId, field.id, true);
  const ordered = useMemo(
    () => [...(history.data ?? [])].sort((a, b) => Date.parse(b.acquired_at) - Date.parse(a.acquired_at)),
    [history.data]
  );
  const [picked, setPicked] = useState<string | null>(null);
  const selected = ordered.find((entry) => entry.observation_id === (picked ?? item?.latest_observation_id)) ?? ordered[0];
  const isAnswer = Boolean(selected) && selected!.observation_id === item?.latest_observation_id;
  // Images this visit already found too unclear to measure.
  const unclear = (entry: Observation) => unmeasurable(queryClient.getQueryState(measuredQuery(queryClient, identityId, entry).queryKey)?.error);
  const older = ordered.filter((entry) => selected && Date.parse(entry.acquired_at) < Date.parse(selected.acquired_at));
  const before = selected?.analysis_eligible
    ? (isAnswer ? older.find((entry) => entry.observation_id === item?.previous_observation_id) : undefined)
      ?? older.find((entry) => entry.status === "USABLE" && entry.comparison_eligible && !unclear(entry))
    : undefined;
  // Only a date the person picked may be measured for the first time.
  const wants = (entry: Observation | undefined) => Boolean(entry && (entry.analysis_ready || picked === selected?.observation_id));
  const beforeMeasured = useMeasured(identityId, before, wants(before));
  const afterMeasured = useMeasured(identityId, selected, wants(selected));
  const comparable = Boolean(before && selected?.comparison_eligible && beforeMeasured.query.isSuccess && afterMeasured.query.isSuccess);
  const change = useQuery({
    queryKey: ["field-change", identityId, field.id, before?.observation_id, selected?.observation_id],
    queryFn: ({ signal }) => apiFetch<FieldChange>(
      `/api/v1/fields/${field.id}/change?${new URLSearchParams({ before: before!.observation_id, after: selected!.observation_id })}`,
      { signal }
    ),
    enabled: comparable,
    retry: false,
    staleTime: 5 * 60_000
  });
  useReportAuth([history.error, beforeMeasured.query.error, afterMeasured.query.error, change.error], onTerminalAuth);

  if (history.isPending) return <p className={styles.note} role="status">กำลังโหลดภาพย้อนหลัง…</p>;
  if (history.isError) {
    return (
      <>
        <p className={styles.note} role="alert">โหลดภาพย้อนหลังไม่สำเร็จ</p>
        <button type="button" className={styles.action} onClick={() => void history.refetch()}>ลองอีกครั้ง</button>
      </>
    );
  }
  if (!selected) return <p className={styles.note}>ยังไม่มีภาพของแปลงนี้</p>;

  // Only an answer for exactly this pair, with every number present, may be shown.
  const result = change.data;
  const matches = result
    && result.field_id === field.id
    && result.before_observation_id === before?.observation_id
    && result.after_observation_id === selected.observation_id;
  const usable = matches && result.status === "USABLE" && result.ndvi_delta !== null && result.changed_area_rai !== null && result.changed_area_sqm !== null
    ? result as FieldChange & { ndvi_delta: number; changed_area_rai: number; changed_area_sqm: number }
    : null;
  const decrease = usable && usable.changed_area_sqm > 0 ? usable.geometry : null;
  const summary = afterMeasured.query.data?.summary;
  const problem = unusableNote(selected);
  const waiting = [before, selected].some((entry) => entry?.analysis_eligible && !wants(entry));
  const failed = [beforeMeasured.query, afterMeasured.query, change].filter((query) => query.isError && !unmeasurable(query.error));
  const showPair = !problem && !(pairShownAbove && isAnswer);
  const imagery: PairImagery | null = before && !problem && before.imagery_available && selected.imagery_available ? {
    fieldId: field.id,
    fieldName: field.name,
    geometry: field.geometry,
    before: { observationId: before.observation_id, acquiredAt: before.acquired_at },
    after: { observationId: selected.observation_id, acquiredAt: selected.acquired_at },
    archive: archivePair(field, before, selected)
  } : null;

  return (
    <>
      <div className={styles.dates} role="group" aria-label="เลือกวันที่ของภาพ">
        {ordered.slice(0, MAX_DATES).map((entry) => (
          <button
            key={entry.observation_id}
            type="button"
            aria-pressed={entry.observation_id === selected.observation_id}
            data-observation-id={entry.observation_id}
            onClick={() => setPicked(entry.observation_id)}
          >
            <strong>{imageDate(entry.acquired_at)}</strong>
            <small>{unclear(entry) ? "เห็นไม่ชัด" : dateState(entry)}</small>
          </button>
        ))}
      </div>
      {problem ? <p className={styles.note} role="status">{problem}</p> : null}
      {showPair ? (
        <div className={styles.pair} data-single={before ? undefined : "true"}>
          {before ? <DatePanel label="ก่อนหน้า" field={field} observation={before} measured={beforeMeasured} wanted={wants(before)} /> : null}
          <DatePanel label="วันที่เลือก" field={field} observation={selected} measured={afterMeasured} wanted={wants(selected)} decrease={decrease} />
        </div>
      ) : null}
      {waiting && !problem ? (
        <button type="button" className={styles.action} onClick={() => setPicked(selected.observation_id)}>{selected.analysis_ready ? "วัดภาพก่อนหน้ามาเทียบ" : "วัดความเขียวของภาพนี้"}</button>
      ) : null}
      {failed.length ? (
        <button type="button" className={styles.action} onClick={() => failed.forEach((query) => void query.refetch())}>ลองโหลดอีกครั้ง</button>
      ) : null}
      {problem ? null : (
        <>
          <div className={styles.legend} aria-hidden="true"><span>เขียวน้อย</span><i /><span>เขียวมาก</span></div>
          <dl className={styles.numbers}>
            <div><dt>ค่าความเขียว (NDVI)</dt><dd>{summary ? summary.ndvi_mean.toFixed(2) : "—"}</dd></div>
            <div><dt>ต่างจากครั้งก่อน</dt><dd>{usable ? deltaText(usable.ndvi_delta) : "—"}</dd></div>
            <div><dt>ส่วนที่เขียวน้อยลง</dt><dd>{usable ? changedArea(usable) : "—"}</dd></div>
            <div><dt>ขนาดแปลง</dt><dd>{fieldRai(field.area_rai)}</dd></div>
          </dl>
          {!before ? <p className={styles.note}>ไม่มีภาพก่อนหน้านี้ให้เทียบ</p> : null}
          {change.isError ? <p className={styles.note} role="alert">{isQuotaExhausted(change.error) ? QUOTA_EXHAUSTED_MESSAGE : "โหลดผลเทียบไม่สำเร็จ"}</p> : null}
          {change.isSuccess && !usable ? <p className={styles.note} role="status">ภาพสองวันนี้ยังเทียบกันไม่ได้</p> : null}
          {/* What the value means, without its next steps: the panel's headline is the only advice. */}
          {summary?.guidance ? <p className={styles.note}>ค่านี้แปลว่า{summary.guidance.title} · {summary.guidance.meaning}</p> : null}
        </>
      )}
      {imagery ? <TrueColourPair imagery={imagery} onTerminalAuth={onTerminalAuth} /> : null}
      {archivedPhoto(field.geometry, selected.acquired_at) ? <p className={styles.note}>{ARCHIVE_NDVI_NOTE}</p> : null}
    </>
  );
}

function changedArea(change: { changed_area_sqm: number; changed_area_rai: number }): string {
  if (change.changed_area_sqm === 0) return "ไม่มี";
  return change.changed_area_rai < 0.005 ? "ไม่ถึง 0.01 ไร่" : `${change.changed_area_rai.toFixed(2)} ไร่`;
}

function archivePair(field: FieldBoundary, before: Observation, after: Observation): PairImagery["archive"] {
  const first = archivedPhoto(field.geometry, before.acquired_at);
  const last = archivedPhoto(field.geometry, after.acquired_at);
  return first && last ? { before: first, after: last } : undefined;
}

export function FieldHistoryDisclosure(props: Shared & { pairShownAbove: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details className={mapWorkspaceStyles.moreDetails} data-more-details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>ดูภาพย้อนหลังและตัวเลข</summary>
      {/* Nothing is read until the person opens it. */}
      {open ? (
        <div className={styles.history}>
          <History {...props} />
          <SatelliteStatusCard
            className={mapWorkspaceStyles.satelliteEvidence}
            fieldId={props.field.id}
            identityId={props.identityId}
            onTerminalAuth={props.onTerminalAuth}
          />
        </div>
      ) : null}
    </details>
  );
}
