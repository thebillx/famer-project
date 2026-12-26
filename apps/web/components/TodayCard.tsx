"use client";

import { useEffect, useState } from "react";
import { ApiError, apiFetchContextPreview, isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE, type PreviewBounds } from "../lib/api";
import { ARCHIVE_NOTE, contextFrame, type ArchivedPhoto } from "../lib/archivedPhoto";
import type { GeoJsonPolygon } from "../lib/types";
import { mapWorkspaceStyles as styles } from "./MapWorkspaceShell";

export type TodayTone = "attention" | "clear" | "unsure" | "none";

export type TodayImagery = {
  fieldId: string;
  fieldName: string;
  geometry: GeoJsonPolygon;
  before: { observationId: string; acquiredAt: string };
  after: { observationId: string; acquiredAt: string };
  /** Photos shipped with the app: shown at once, because no provider request is made. */
  archive?: { before: ArchivedPhoto; after: ArchivedPhoto };
};

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);

const shortDate = (value: string) =>
  new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(value));

/** Demo observations never have a true-colour image, so asking again cannot help. */
function hasNoImagery(error: unknown): boolean {
  return error instanceof ApiError
    && (error.code === "demo_preview_unavailable" || error.code === "demo_cached_preview_unavailable");
}

function imageryProblem(error: unknown): string {
  const code = error instanceof ApiError ? error.code : "";
  if (hasNoImagery(error)) return "ข้อมูลตัวอย่างนี้ไม่มีภาพสีจริง";
  if (code === "satellite_no_data" || code === "satellite_insufficient_quality") return "วันนั้นภาพไม่ชัดพอ เช่น มีเมฆบัง";
  if (code === "rate_limited") return "ขอภาพบ่อยเกินไป ลองใหม่อีกสักครู่";
  if (isQuotaExhausted(error)) return QUOTA_EXHAUSTED_MESSAGE;
  return "โหลดภาพไม่สำเร็จ";
}

type Shot = { state: "loading" } | { state: "ready"; url: string; bounds: PreviewBounds } | { state: "error"; message: string; final: boolean };

/**
 * The field outline as an SVG path in a 0-100 box over the image. The provider renders the
 * CRS84 frame on a regular longitude/latitude grid, so the mapping is linear.
 */
export function outlinePath(geometry: GeoJsonPolygon, [west, south, east, north]: PreviewBounds): string {
  const x = (lon: number) => ((lon - west) / (east - west)) * 100;
  const y = (lat: number) => ((north - lat) / (north - south)) * 100;
  return geometry.coordinates
    .filter((ring) => ring.length >= 3)
    .map((ring) => `M${ring.map(([lon, lat]) => `${x(lon).toFixed(3)} ${y(lat).toFixed(3)}`).join("L")}Z`)
    .join("");
}

/** The archived pair, cropped to the field's surroundings. Dates carry the year: they are not recent. */
function ArchivedImages({ imagery, archive }: { imagery: TodayImagery; archive: NonNullable<TodayImagery["archive"]> }) {
  const frame = contextFrame(imagery.geometry);
  const [west, south, east, north] = frame;
  const percent = (value: number) => `${(value * 100).toFixed(3)}%`;
  return (
    <div className={styles.todayImagery}>
      <div className={styles.todayPair}>
        {(["before", "after"] as const).map((key) => {
          const photo = archive[key];
          const date = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(photo.date));
          const label = `${key === "before" ? "ครั้งก่อน" : "ล่าสุด"} · ${date}`;
          return (
            <figure key={key} data-shot-state="ready">
              <figcaption>{label}</figcaption>
              <div className={`${styles.todayFrame} ${styles.todayArchiveFrame}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={`ภาพดาวเทียมสีจริงรอบ ${imagery.fieldName} ${label} เส้นขาวคือขอบแปลง`}
                  style={{
                    left: percent((photo.bounds[0] - west) / (east - west)),
                    top: percent((north - photo.bounds[3]) / (north - south)),
                    width: percent((photo.bounds[2] - photo.bounds[0]) / (east - west)),
                    height: percent((photo.bounds[3] - photo.bounds[1]) / (north - south))
                  }}
                />
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" data-field-outline="">
                  <path d={outlinePath(imagery.geometry, frame)} />
                </svg>
              </div>
            </figure>
          );
        })}
      </div>
      <small className={styles.todayAttribution}>{ARCHIVE_NOTE}</small>
    </div>
  );
}

/**
 * Two true-colour images of one field, fetched only after the person asks for them:
 * the preview contract allows no automatic provider request.
 */
function TwoDayImages({ imagery, onTerminalAuth }: { imagery: TodayImagery; onTerminalAuth: () => void }) {
  const [shots, setShots] = useState<Record<"before" | "after", Shot>>({ before: { state: "loading" }, after: { state: "loading" } });
  const [attempt, setAttempt] = useState(0);

  const { fieldId } = imagery;
  const beforeId = imagery.before.observationId;
  const afterId = imagery.after.observationId;

  // Keyed on ids, not the imagery object: a refetch that returns the same pair never requests again.
  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    setShots({ before: { state: "loading" }, after: { state: "loading" } });
    for (const [key, observationId] of [["before", beforeId], ["after", afterId]] as const) {
      apiFetchContextPreview(`/api/v1/fields/${fieldId}/observations/${observationId}/preview?view=context`)
        .then(({ blob, bounds }) => {
          if (!live) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          setShots((old) => ({ ...old, [key]: { state: "ready", url, bounds } }));
        })
        .catch((error: unknown) => {
          if (error instanceof ApiError && AUTH_FAILURES.has(error.code)) onTerminalAuth();
          if (live) setShots((old) => ({ ...old, [key]: { state: "error", message: imageryProblem(error), final: hasNoImagery(error) } }));
        });
    }
    return () => {
      live = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [afterId, attempt, beforeId, fieldId, onTerminalAuth]);

  const pair = [shots.before, shots.after];
  const canRetry = pair.some((shot) => shot.state === "error" && !shot.final);
  if (pair.every((shot) => shot.state === "error" && shot.final)) {
    return <p className={styles.todayNoImages} role="status">ข้อมูลตัวอย่างนี้ไม่มีภาพสีจริง</p>;
  }
  return (
    <div className={styles.todayImagery}>
      <div className={styles.todayPair}>
        {(["before", "after"] as const).map((key) => {
          const shot = shots[key];
          const label = `${key === "before" ? "ครั้งก่อน" : "ล่าสุด"} · ${shortDate(imagery[key].acquiredAt)}`;
          return (
            <figure key={key} data-shot-state={shot.state}>
              <figcaption>{label}</figcaption>
              {shot.state === "ready" ? (
                <div className={styles.todayFrame}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={shot.url} alt={`ภาพดาวเทียมสีจริงรอบ ${imagery.fieldName} ${label} เส้นขาวคือขอบแปลง`} />
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" data-field-outline="">
                    <path d={outlinePath(imagery.geometry, shot.bounds)} />
                  </svg>
                </div>
              ) : (
                <div className={styles.todayShotState} role={shot.state === "error" ? "alert" : "status"}>
                  {shot.state === "loading" ? "กำลังโหลดภาพ…" : shot.message}
                </div>
              )}
            </figure>
          );
        })}
      </div>
      {canRetry ? (
        <button type="button" className={styles.todayGhost} onClick={() => setAttempt((value) => value + 1)}>ลองโหลดภาพอีกครั้ง</button>
      ) : null}
      {pair.some((shot) => shot.state === "ready") ? (
        <small className={styles.todayAttribution}>Contains modified Copernicus Sentinel data</small>
      ) : null}
    </div>
  );
}

/** Today's one answer for the whole farm: go or not, which field, and its two images on request. */
export function TodayCard({
  tone,
  headline,
  body,
  focusFieldId,
  imagery,
  onFocusField,
  onTerminalAuth
}: {
  tone: TodayTone;
  headline: string;
  body: string;
  focusFieldId: string | null;
  imagery: TodayImagery | null;
  onFocusField: (fieldId: string) => void;
  onTerminalAuth: () => void;
}) {
  const [canSpeak, setCanSpeak] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  // The pair the person asked to see. Images show only while it is still the current pair, so a
  // new field or pair is never fetched without a new press.
  const [requestedKey, setRequestedKey] = useState<string | null>(null);
  const imageryKey = imagery ? `${imagery.fieldId}:${imagery.before.observationId}:${imagery.after.observationId}` : null;
  const showImages = imageryKey !== null && requestedKey === imageryKey;
  const spokenText = `${headline} ${body}`;

  useEffect(() => {
    setCanSpeak(typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window);
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  // Forget a press once its pair is gone, so coming back to that pair also needs a new press.
  useEffect(() => {
    if (requestedKey !== null && requestedKey !== imageryKey) setRequestedKey(null);
  }, [imageryKey, requestedKey]);

  // Never keep reading an answer that has changed.
  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [spokenText]);

  const speak = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = "th-TH";
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(utterance);
  };

  const chip = { attention: "ควรไปดู", clear: "ปกติ", unsure: "ยังบอกไม่ได้", none: "ยังไม่มีผล" }[tone];
  return (
    <section className={styles.todayCard} data-tone={tone} data-has-priority={tone === "attention" ? "true" : "false"} aria-label="สรุปพื้นที่ควรตรวจ">
      <div className={styles.todayTop}>
        <span className={styles.todayChip}><i aria-hidden="true" />{chip}</span>
        {canSpeak ? (
          <button type="button" className={styles.todayVoice} aria-pressed={speaking} onClick={speak}>
            <span aria-hidden="true">{speaking ? "■" : "▶"}</span>{speaking ? "หยุด" : "ฟัง"}
          </button>
        ) : null}
      </div>
      <strong className={styles.todayHeadline}>{headline}</strong>
      <p>{body}</p>
      {imagery ? (
        imagery.archive ? (
          <ArchivedImages imagery={imagery} archive={imagery.archive} />
        ) : showImages ? (
          <TwoDayImages imagery={imagery} onTerminalAuth={onTerminalAuth} />
        ) : (
          <button type="button" className={styles.todayGhost} onClick={() => setRequestedKey(imageryKey)}>
            ดูภาพดาวเทียมสองวัน
          </button>
        )
      ) : null}
      {focusFieldId ? (
        <button type="button" className={styles.todayMain} onClick={() => onFocusField(focusFieldId)}>
          <span>ดูแปลงนี้บนแผนที่</span><span aria-hidden="true">→</span>
        </button>
      ) : null}
    </section>
  );
}
