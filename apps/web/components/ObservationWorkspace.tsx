"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { fieldTitle } from "../lib/fieldTitle";
import { ApiError, apiFetch, apiFetchBlob, apiFetchContextPreview, isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE, type PreviewBounds } from "../lib/api";
import { ARCHIVE_NDVI_NOTE, archivedPhoto } from "../lib/archivedPhoto";
import { NdviGuidanceNote } from "./NdviGuidanceNote";
import type { FieldBoundary, FieldChange, GeoJsonMultiPolygon, Observation, ObservationNdviSummary, ObservationRaster, User } from "../lib/types";
import { MapCreditsDetails } from "./MapCredits";
import { SpatialEvidenceMap, type SpatialImageState } from "./SpatialEvidenceMap";
import styles from "./observation-workspace.module.css";

type Mode = "ndvi" | "change" | "photo";
type SpatialImage = { url: string; bounds: [number, number, number, number] };
type AnalysisAttempt = "idle" | "measuring" | "success" | "failed";
type Assets = {
  identityKey: string;
  preview?: string;
  raster?: string;
  summary?: ObservationNdviSummary;
  rasterMeta?: ObservationRaster;
  error?: unknown;
  loading: boolean;
  attempt: AnalysisAttempt;
};
type ChangeState = { identityKey: string; value?: FieldChange; error?: unknown; loading: boolean };

const OBSERVATION_ANALYSIS_VERSION = "agriscope-ndvi-summary-v1+agriscope-ndvi-raster-v1";
const TERMINAL_AUTH = new Set(["authentication_required", "invalid_refresh_token"]);
const TERMINATED_EVENT = "agriscope:protected-workspace-terminated";
// UTC, like the scene dates in the photo archive: a device in another timezone must not shift an image by a day.
const thaiDate = (value: string) => new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));
const shortDate = (value: string) => new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(value));
const cloudLabel = (value: number | null) => value === null ? "ไม่ระบุ" : `${Math.round(value)}%`;
const revoke = (url?: string) => { if (url?.startsWith("blob:")) URL.revokeObjectURL(url); };
const fieldBounds = (field: FieldBoundary): [number, number, number, number] => {
  const ring = field.geometry.coordinates[0] ?? [];
  return [Math.min(...ring.map(([x]) => x)), Math.min(...ring.map(([, y]) => y)), Math.max(...ring.map(([x]) => x)), Math.max(...ring.map(([, y]) => y))];
};
const sameInstant = (left: string, right: string) => new Date(left).getTime() === new Date(right).getTime();

function observationIdentity(fieldId: string, observation: Observation | undefined) {
  if (!observation) return "";
  return [fieldId, observation.observation_id, observation.acquired_at, observation.geometry_hash ?? "no-geometry", observation.analysis_eligible ? OBSERVATION_ANALYSIS_VERSION : "preview-only"].join(":");
}

function comparisonIdentity(fieldId: string, before: Observation | undefined, after: Observation | undefined) {
  if (!before || !after) return "";
  return [fieldId, before.observation_id, after.observation_id, before.geometry_hash ?? "no-geometry", after.geometry_hash ?? "no-geometry", OBSERVATION_ANALYSIS_VERSION].join(":");
}

function isUniformNdviSummary(summary: ObservationNdviSummary | undefined) {
  return Boolean(
    summary
      && summary.assessable
      && summary.valid_sample_count > 0
      && summary.ndvi_stddev === 0
      && summary.ndvi_min === summary.ndvi_max
      && summary.ndvi_mean === summary.ndvi_min
  );
}

function isSyntheticUniformPair(
  before: Observation,
  after: Observation,
  beforeSummary: ObservationNdviSummary | undefined,
  afterSummary: ObservationNdviSummary | undefined,
) {
  return before.source === "ข้อมูลสาธิต"
    && after.source === "ข้อมูลสาธิต"
    && isUniformNdviSummary(beforeSummary)
    && isUniformNdviSummary(afterSummary);
}

function changedAreaLabel(change: FieldChange) {
  if (change.changed_area_sqm === null || change.changed_area_rai === null) return null;
  if (change.changed_area_sqm > 0 && change.changed_area_rai < 0.005) return "<0.01 ไร่";
  return `${change.changed_area_rai.toFixed(2)} ไร่`;
}

/** Two decimals, or three when the change is too small for two: 0.476 to 0.474 must not read as 0.48 to 0.47 with a change of 0.00. */
const ndviDigits = (delta: number | null | undefined) => delta != null && Math.abs(delta) < 0.01 ? 3 : 2;

function announceAuth(error: unknown) {
  if (error instanceof ApiError && TERMINAL_AUTH.has(error.code)) window.dispatchEvent(new Event(TERMINATED_EVENT));
}

function useProtectedWorkspaceTermination() {
  const client = useQueryClient();
  const [terminated, setTerminated] = useState(false);
  useEffect(() => {
    const stop = () => { setTerminated(true); void client.cancelQueries(); client.clear(); };
    window.addEventListener(TERMINATED_EVENT, stop);
    return () => window.removeEventListener(TERMINATED_EVENT, stop);
  }, [client]);
  return terminated;
}

type PhotoImage = { url: string; bounds: PreviewBounds };
type FieldPhoto = { state: "idle" | "loading" | "ready" | "error"; image?: PhotoImage; message?: string; error?: unknown };
type FetchedPhoto = { key: string; state: "loading" | "ready" | "error"; image?: PhotoImage; message?: string; error?: unknown };

const IDLE_PHOTO: FieldPhoto = { state: "idle" };
const LOADING_PHOTO: FieldPhoto = { state: "loading" };

function photoProblem(error: unknown): string {
  const code = error instanceof ApiError ? error.code : "";
  if (error instanceof ApiError && (error.status === 403 || code === "forbidden")) return "บัญชีนี้ไม่มีสิทธิ์ดูภาพจริง";
  if (code === "demo_preview_unavailable" || code === "demo_cached_preview_unavailable") return "ข้อมูลตัวอย่างนี้ไม่มีภาพจริง";
  if (code === "satellite_no_data" || code === "satellite_insufficient_quality") return "วันนั้นภาพไม่ชัดพอ เช่น มีเมฆบัง";
  if (code === "rate_limited") return "ขอภาพบ่อยเกินไป ลองใหม่อีกสักครู่";
  if (isQuotaExhausted(error)) return QUOTA_EXHAUSTED_MESSAGE;
  return "โหลดภาพจริงไม่สำเร็จ";
}

/**
 * The field's own true-colour Sentinel-2 image for the selected date. It is requested
 * only after the person picks "ภาพจริง" (the preview contract allows no automatic
 * provider request), shared while in flight, and kept for the page's lifetime so
 * toggling back costs nothing. The returned image object is stable per date.
 */
function useFieldPhoto(field: FieldBoundary, observation: Observation | undefined, active: boolean): FieldPhoto {
  const fieldId = field.id;
  const observationId = observation?.observation_id;
  const acquiredAt = observation?.acquired_at;
  const imageryAvailable = observation?.imagery_available ?? false;
  const key = observation ? `${fieldId}:${observation.observation_id}:${observation.geometry_hash ?? "no-geometry"}` : "";
  // The demo window ships its real photos with the app: showing one asks no provider.
  const archivedImage = useMemo<PhotoImage | undefined>(() => {
    const archived = acquiredAt ? archivedPhoto(field.geometry, acquiredAt) : null;
    return archived ? { url: archived.url, bounds: archived.bounds } : undefined;
  }, [acquiredAt, field.geometry]);
  const [fetched, setFetched] = useState<FetchedPhoto>({ key: "", state: "loading" });
  const cacheRef = useRef(new globalThis.Map<string, PhotoImage>());
  const inflightRef = useRef(new globalThis.Map<string, Promise<PhotoImage>>());
  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    const cache = cacheRef.current;
    const inflight = inflightRef.current;
    return () => {
      disposedRef.current = true;
      cache.forEach((item) => revoke(item.url));
      cache.clear();
      inflight.clear();
    };
  }, []);
  const hasArchive = archivedImage !== undefined;
  useEffect(() => {
    if (!active || !observationId || hasArchive) return;
    const cached = cacheRef.current.get(key);
    if (cached) { setFetched({ key, state: "ready", image: cached }); return; }
    if (!imageryAvailable) { setFetched({ key, state: "error", message: "วันที่นี้ไม่มีภาพจริงให้ดู" }); return; }
    let live = true;
    setFetched({ key, state: "loading" });
    let request = inflightRef.current.get(key);
    if (!request) {
      request = apiFetchContextPreview(`/api/v1/fields/${fieldId}/observations/${observationId}/preview?view=context`)
        .then(({ blob, bounds }) => {
          const url = URL.createObjectURL(blob);
          if (disposedRef.current) { revoke(url); throw new Error("disposed"); }
          const image = { url, bounds };
          cacheRef.current.set(key, image);
          return image;
        })
        .finally(() => { inflightRef.current.delete(key); });
      inflightRef.current.set(key, request);
    }
    request
      .then((image) => { if (live) setFetched({ key, state: "ready", image }); })
      .catch((error: unknown) => { if (live && !disposedRef.current) setFetched({ key, state: "error", message: photoProblem(error), error }); });
    return () => { live = false; };
  }, [active, fieldId, hasArchive, imageryAvailable, key, observationId]);
  if (!active) return IDLE_PHOTO;
  if (archivedImage) return { state: "ready", image: archivedImage };
  return fetched.key === key ? fetched : LOADING_PHOTO;
}

function useObservationAssets(fieldId: string, observation: Observation | undefined, mode: Mode, withPreview = true) {
  const queryClient = useQueryClient();
  const identityKey = observationIdentity(fieldId, observation);
  const [assets, setAssets] = useState<Assets>({ identityKey: "", loading: false, attempt: "idle" });
  const assetsRef = useRef(assets);
  const epochRef = useRef(0);
  const imageEpochRef = useRef(0);
  useEffect(() => { assetsRef.current = assets; }, [assets]);

  useEffect(() => {
    const epoch = ++epochRef.current;
    const initialAttempt: AnalysisAttempt = observation?.analysis_eligible ? "measuring" : "idle";
    setAssets((old) => {
      if (old.identityKey !== identityKey) {
        revoke(old.preview);
        revoke(old.raster);
        return { identityKey, loading: Boolean(observation && observation.status !== "UNAVAILABLE"), attempt: initialAttempt };
      }
      return { ...old, loading: Boolean(observation && observation.status !== "UNAVAILABLE"), attempt: old.attempt === "success" ? "success" : initialAttempt, error: undefined };
    });
    if (!observation || observation.status === "UNAVAILABLE") return;

    const requests: Promise<void>[] = [];
    if (observation.imagery_available && withPreview) {
      requests.push(apiFetchBlob(`/api/v1/fields/${fieldId}/observations/${observation.observation_id}/preview`).then((blob) => {
        if (epochRef.current !== epoch) return;
        const url = URL.createObjectURL(blob);
        if (epochRef.current !== epoch) { revoke(url); return; }
        setAssets((old) => {
          if (old.identityKey !== identityKey) { revoke(url); return old; }
          revoke(old.preview);
          return { ...old, preview: url };
        });
      }).catch((error: unknown) => {
        announceAuth(error);
        if (epochRef.current === epoch) setAssets((old) => old.identityKey === identityKey ? { ...old, error } : old);
      }));
    }

    if (observation.analysis_eligible) {
      requests.push(apiFetch<ObservationNdviSummary>(`/api/v1/fields/${fieldId}/observations/${observation.observation_id}/ndvi-summary`).then((summary) => {
        if (
          summary.field_id !== fieldId
          || summary.observation_id !== observation.observation_id
          || !sameInstant(summary.acquired_at, observation.acquired_at)
          || summary.geometry_hash !== observation.geometry_hash
          || summary.algorithm_version !== OBSERVATION_ANALYSIS_VERSION
        ) throw new ApiError("ข้อมูลตอบกลับไม่ตรงกับ identity ของภาพที่ร้องขอ", { status: null, code: "invalid_response", requestId: null });
        if (epochRef.current !== epoch) return;
        setAssets((old) => old.identityKey === identityKey ? { ...old, summary, attempt: "success" } : old);
        const principal = queryClient.getQueryData<User>(["current-user"]);
        if (principal) {
          queryClient.setQueryData<Observation[]>(["observations", principal.id, fieldId], (current) => current?.map((item) => item.observation_id === observation.observation_id ? { ...item, analysis_ready: true } : item));
        }
      }).catch((error: unknown) => {
        announceAuth(error);
        if (epochRef.current === epoch) setAssets((old) => old.identityKey === identityKey ? { ...old, error, attempt: "failed" } : old);
      }));

      requests.push(apiFetch<ObservationRaster>(`/api/v1/fields/${fieldId}/observations/${observation.observation_id}/ndvi-raster`).then((rasterMeta) => {
        if (
          rasterMeta.field_id !== fieldId
          || rasterMeta.observation_id !== observation.observation_id
          || !sameInstant(rasterMeta.acquired_at, observation.acquired_at)
          || rasterMeta.geometry_hash !== observation.geometry_hash
          || rasterMeta.algorithm_version !== OBSERVATION_ANALYSIS_VERSION
        ) throw new ApiError("ข้อมูล raster ตอบกลับไม่ตรงกับ identity ของภาพที่เลือก", { status: null, code: "invalid_response", requestId: null });
        if (epochRef.current === epoch) setAssets((old) => old.identityKey === identityKey ? { ...old, rasterMeta } : old);
      }).catch((error: unknown) => {
        announceAuth(error);
        if (epochRef.current === epoch) setAssets((old) => old.identityKey === identityKey ? { ...old, error } : old);
      }));
    }

    if (!requests.length) {
      setAssets((old) => old.identityKey === identityKey ? { ...old, loading: false } : old);
    } else {
      void Promise.all(requests).finally(() => {
        if (epochRef.current === epoch) setAssets((old) => old.identityKey === identityKey ? { ...old, loading: false } : old);
      });
    }
    return () => { epochRef.current++; };
  }, [fieldId, identityKey, observation?.analysis_eligible, observation?.imagery_available, observation?.observation_id, observation?.status, queryClient, withPreview]);

  const visibleAssets: Assets = assets.identityKey === identityKey
    ? assets
    : {
        identityKey,
        loading: Boolean(observation && observation.status !== "UNAVAILABLE"),
        attempt: observation?.analysis_eligible ? "measuring" : "idle",
      };

  useEffect(() => {
    const current = ++imageEpochRef.current;
    if (mode !== "ndvi" || !observation?.analysis_eligible || !visibleAssets.rasterMeta || visibleAssets.raster || visibleAssets.error) return;
    void apiFetchBlob(`/api/v1/fields/${fieldId}/observations/${observation.observation_id}/ndvi-raster/image`).then((blob) => {
      if (imageEpochRef.current !== current) return;
      const url = URL.createObjectURL(blob);
      if (imageEpochRef.current !== current) { revoke(url); return; }
      setAssets((old) => {
        if (old.identityKey !== identityKey) { revoke(url); return old; }
        revoke(old.raster);
        return { ...old, raster: url };
      });
    }).catch((error: unknown) => {
      announceAuth(error);
      if (imageEpochRef.current === current) setAssets((old) => old.identityKey === identityKey ? { ...old, error } : old);
    });
    return () => { imageEpochRef.current++; };
  }, [fieldId, identityKey, mode, observation?.analysis_eligible, observation?.observation_id, visibleAssets.error, visibleAssets.raster, visibleAssets.rasterMeta]);

  useEffect(() => () => {
    epochRef.current++;
    imageEpochRef.current++;
    revoke(assetsRef.current.preview);
    revoke(assetsRef.current.raster);
  }, []);

  const imageLoading = mode === "ndvi" && Boolean(observation?.analysis_eligible && visibleAssets.rasterMeta && !visibleAssets.raster && !visibleAssets.error);
  return { assets: visibleAssets, loading: visibleAssets.loading || imageLoading, attempt: visibleAssets.attempt };
}

function useObservationChange(field: FieldBoundary, before: Observation | undefined, after: Observation | undefined) {
  const identityKey = comparisonIdentity(field.id, before, after);
  const [state, setState] = useState<ChangeState>({ identityKey: "", loading: false });
  const [retryVersion, setRetryVersion] = useState(0);
  const retry = () => setRetryVersion((value) => value + 1);
  const epoch = useRef(0);
  useEffect(() => {
    const current = ++epoch.current;
    setState({ identityKey, loading: Boolean(before && after) });
    if (!before || !after) return;
    const query = new URLSearchParams({ before: before.observation_id, after: after.observation_id });
    void apiFetch<FieldChange>(`/api/v1/fields/${field.id}/change?${query}`).then((data) => {
      if (
        data.field_id !== field.id
        || data.before_observation_id !== before.observation_id
        || data.after_observation_id !== after.observation_id
        || data.algorithm_version !== OBSERVATION_ANALYSIS_VERSION
        || data.geometry_hash !== before.geometry_hash
        || data.geometry_hash !== after.geometry_hash
      ) throw new ApiError("ข้อมูลตอบกลับไม่ตรงกับ identity ของช่วงเวลาที่เลือก", { status: null, code: "invalid_response", requestId: null });
      if (epoch.current === current) setState({ identityKey, value: data, loading: false });
    }).catch((error: unknown) => {
      announceAuth(error);
      if (epoch.current === current) setState({ identityKey, error, loading: false });
    });
    return () => { epoch.current++; };
  }, [after?.geometry_hash, after?.observation_id, before?.geometry_hash, before?.observation_id, field.id, identityKey, retryVersion]);
  if (state.identityKey !== identityKey) return { change: null, error: undefined, loading: Boolean(before && after), retry };
  return { change: state.value ?? null, error: state.error, loading: state.loading, retry };
}

const MODE_LABEL: Record<Mode, string> = { ndvi: "NDVI", change: "พื้นที่ NDVI ลดลง", photo: "ภาพจริง" };

function ModeControl({ mode, setMode }: { mode: Mode; setMode: (mode: Mode) => void }) {
  return <div className={styles.modeControl} role="group" aria-label="ชั้นข้อมูล">{(["ndvi", "change", "photo"] as Mode[]).map((item) => <button key={item} type="button" aria-pressed={mode === item} onClick={() => setMode(item)}>{MODE_LABEL[item]}</button>)}</div>;
}

function Timeline({ observations, selected, before, onSelect }: { observations: Observation[]; selected: string; before?: string; onSelect: (id: string) => void }) {
  return <div className={styles.timeline} role="group" aria-label="ช่วงเวลาที่ใช้วิเคราะห์"><span>วันที่ภาพ</span><div className={styles.timelineDates}>{observations.slice(0, 8).reverse().map((item) => <button key={item.observation_id} type="button" data-observation-id={item.observation_id} data-current={item.observation_id === selected} data-before={item.observation_id === before} data-analysis-ready={item.analysis_ready} data-analysis-eligible={item.analysis_eligible} onClick={() => onSelect(item.observation_id)}><i aria-hidden="true" /><strong>{shortDate(item.acquired_at)}</strong><small>{item.observation_id === selected ? "เลือก" : item.status === "POOR_QUALITY" ? "เมฆสูง" : item.analysis_ready ? "วัดแล้ว" : item.analysis_eligible ? "พร้อมประเมิน" : "จำกัด"}</small></button>)}</div></div>;
}

type TrendState = "INSPECT" | "DECREASED" | "INCREASED" | "UNCHANGED" | "NOT_ASSESSABLE" | "NO_COMPARISON" | "PENDING" | "ERROR";

type ChangeLayerNoticeState = "loading" | "error" | "insufficient" | "zero" | "incomplete";

type ChangeLayerNotice = {
  state: ChangeLayerNoticeState;
  title: string;
  detail: string;
};

function changeLayerNotice(
  change: FieldChange | null,
  before: Observation | undefined,
  loading: boolean,
  error: unknown,
): ChangeLayerNotice | null {
  if (!before) {
    return {
      state: "insufficient",
      title: "ข้อมูลไม่พอที่จะวัดพื้นที่ลดลง",
      detail: "ต้องมีภาพที่ใช้เปรียบเทียบได้อย่างน้อยสองช่วงเวลา จึงจะแสดงพื้นที่ NDVI ลดลง"
    };
  }
  if (error) {
    return {
      state: "error",
      title: "โหลดผลเปรียบเทียบไม่สำเร็จ",
      detail: isQuotaExhausted(error) ? QUOTA_EXHAUSTED_MESSAGE : "ยังไม่แสดงชั้นการเปลี่ยนแปลงจนกว่าจะโหลดผลวัดได้ กรุณาลองอีกครั้ง"
    };
  }
  if (loading && !change) {
    return {
      state: "loading",
      title: "กำลังตรวจพื้นที่ร่วมที่ใช้วัดได้",
      detail: "ชั้นการเปลี่ยนแปลงจะแสดงเมื่อผลวัดของทั้งสองช่วงเวลาพร้อม"
    };
  }
  if (!change || change.status === "NOT_ASSESSABLE") {
    if (!change) {
      return {
        state: "insufficient",
        title: "ข้อมูลไม่พอที่จะวัดพื้นที่ลดลง",
        detail: "ยังไม่มีผลวัดที่ประเมินได้สำหรับช่วงเวลาที่เลือก จึงไม่แปลงข้อมูลที่ขาดเป็นศูนย์"
      };
    }
    return {
      state: "insufficient",
      title: "ข้อมูลไม่พอที่จะวัดพื้นที่ลดลง",
      detail: `พื้นที่ร่วมที่ใช้วัดได้ ${(change.support.common_support_ratio * 100).toFixed(1)}% ของจุดวัดในแปลง ต่ำกว่าเกณฑ์ ${(change.support.minimum_required_ratio * 100).toFixed(1)}% จึงไม่แสดงพื้นที่ลดลง`
    };
  }
  if (change.changed_area_sqm === null || change.changed_area_rai === null || change.ndvi_delta === null) {
    return {
      state: "incomplete",
      title: "ผลวัดยังไม่ครบ",
      detail: "ยังไม่แสดงชั้นการเปลี่ยนแปลง เพราะผลวัดจากเซิร์ฟเวอร์มีข้อมูลไม่ครบ"
    };
  }
  if (change.changed_area_sqm === 0) {
    return {
      state: "zero",
      title: "ไม่พบพื้นที่ที่ NDVI ลดลงถึงเกณฑ์",
      detail: ""
    };
  }
  if (!change.geometry?.coordinates.length) {
    return {
      state: "incomplete",
      title: "ผลวัดยังไม่ครบ",
      detail: "ผลวัดพบพื้นที่ที่ควรตรวจ แต่ยังไม่มีขอบเขตจากเซิร์ฟเวอร์ให้แสดงบนแผนที่"
    };
  }
  return null;
}

function ChangeLayerNotice({ notice, onRetry }: { notice: ChangeLayerNotice; onRetry: () => void }) {
  return <div className={styles.changeLayerNotice} data-change-state={notice.state} role={notice.state === "error" ? "alert" : "status"}>
    <strong>{notice.title}</strong>
    {notice.detail ? <span>{notice.detail}</span> : null}
    {notice.state === "error" ? <button type="button" className={styles.primaryAction} onClick={onRetry}>ลองโหลดผลอีกครั้ง</button> : null}
  </div>;
}

function trendSummary(change: FieldChange | null, before: Observation | undefined, loading: boolean, error: unknown): { state: TrendState; title: string; detail: string } {
  if (!before) {
    return {
      state: "NO_COMPARISON",
      title: "ยังสรุปแนวโน้มไม่ได้",
      detail: "ต้องมีภาพอย่างน้อยสองครั้ง"
    };
  }
  if (error) {
    return {
      state: "ERROR",
      title: "โหลดแนวโน้มไม่สำเร็จ",
      detail: isQuotaExhausted(error) ? QUOTA_EXHAUSTED_MESSAGE : "ลองอีกครั้ง"
    };
  }
  if (loading && !change) {
    return {
      state: "PENDING",
      title: "กำลังตรวจแนวโน้มล่าสุด",
      detail: `เทียบกับ ${thaiDate(before.acquired_at)}`
    };
  }
  if (!change) {
    return {
      state: "NO_COMPARISON",
      title: "ยังสรุปแนวโน้มไม่ได้",
      detail: ""
    };
  }
  if (change.status === "NOT_ASSESSABLE") {
    return {
      state: "NOT_ASSESSABLE",
      title: "ข้อมูลยังไม่พอสำหรับสรุปแนวโน้ม",
      detail: "ภาพสองครั้งนี้ยังเทียบกันไม่ได้"
    };
  }
  if (change.changed_area_sqm === null || change.changed_area_rai === null || change.ndvi_delta === null) {
    return {
      state: "NO_COMPARISON",
      title: "ยังสรุปแนวโน้มไม่ได้",
      detail: "ข้อมูลไม่ครบ"
    };
  }
  if (change.changed_area_sqm > 0) {
    return {
      state: "INSPECT",
      title: "พบพื้นที่ควรตรวจ",
      detail: `รวม ${changedAreaLabel(change)} เทียบกับ ${thaiDate(before.acquired_at)}`
    };
  }
  const delta = change.ndvi_delta;
  // A change too small for the server's guidance to call a rise or fall reads as "about the same".
  if (change.guidance?.code === "STABLE") {
    return {
      state: "UNCHANGED",
      title: "NDVI ใกล้เคียงครั้งก่อน",
      detail: `${delta < 0 ? "ลดลง" : delta > 0 ? "เพิ่มขึ้น" : "เปลี่ยน"}เพียง ${Math.abs(delta).toFixed(ndviDigits(delta))}`
    };
  }
  if (delta < 0) {
    return {
      state: "DECREASED",
      title: "NDVI ลดลงจากครั้งก่อน",
      detail: `ลดลง ${Math.abs(delta).toFixed(ndviDigits(delta))}`
    };
  }
  if (delta > 0) {
    return {
      state: "INCREASED",
      title: "NDVI เพิ่มขึ้นจากครั้งก่อน",
      detail: `เพิ่มขึ้น ${delta.toFixed(ndviDigits(delta))}`
    };
  }
  return {
    state: "UNCHANGED",
    title: "NDVI ใกล้เคียงครั้งก่อน",
    detail: ""
  };
}

function WorkspaceMessage({ title, body, login = false }: { title: string; body: string; login?: boolean }) {
  return <div className={styles.message} role="alert"><h1>{title}</h1><p>{body}</p>{login ? <Link href="/login?mode=login">ไปหน้าเข้าสู่ระบบ</Link> : null}</div>;
}

export function FieldAnalysisWorkspace({ field, observations }: { field: FieldBoundary; observations: Observation[] }) {
  const terminated = useProtectedWorkspaceTermination();
  const ordered = useMemo(() => [...observations].sort((a, b) => new Date(b.acquired_at).getTime() - new Date(a.acquired_at).getTime()), [observations]);
  const creditsHostRef = useRef<HTMLDivElement | null>(null);
  // One credit for every year in the timeline, so picking a date never rebuilds the map.
  const imageryCredit = useMemo(() => {
    const years = ordered.map((item) => new Date(item.acquired_at).getUTCFullYear());
    if (!years.length) return undefined;
    const first = Math.min(...years), last = Math.max(...years);
    return `Contains modified Copernicus Sentinel data ${first === last ? first : `${first}–${last}`}`;
  }, [ordered]);
  const comparisonEligible = ordered.filter((item) => item.status === "USABLE" && item.comparison_eligible);
  const [selectedId, setSelectedId] = useState(ordered[0]?.observation_id ?? "");
  useEffect(() => { if (!ordered.some((item) => item.observation_id === selectedId)) setSelectedId(ordered[0]?.observation_id ?? ""); }, [ordered, selectedId]);
  const selected = ordered.find((item) => item.observation_id === selectedId) ?? ordered[0];
  const before = comparisonEligible.find((item) => selected && new Date(item.acquired_at).getTime() < new Date(selected.acquired_at).getTime());
  const initialMode: Mode = before && selected?.status === "USABLE" && selected.analysis_eligible ? "change" : "ndvi";
  const [mode, setMode] = useState<Mode>(initialMode);
  // Wide screens can fold the result panel away to give the whole width to the map.
  const [panelOpen, setPanelOpen] = useState(true);
  useEffect(() => { setMode(initialMode); }, [field.id]);
  const { assets, loading, attempt } = useObservationAssets(field.id, selected, mode, false);
  const photo = useFieldPhoto(field, selected, mode === "photo");
  const [imageState, setImageState] = useState<SpatialImageState>("loading");
  const changeState = useObservationChange(field, before, selected?.status === "USABLE" && selected.analysis_eligible ? selected : undefined);
  const change = changeState.change;
  if (observations.some((item) => item.field_id !== field.id)) return <WorkspaceMessage title="ข้อมูลตอบกลับไม่ตรงกับแปลงที่เลือก" body="ระบบหยุดแสดงข้อมูลเพื่อป้องกันการเชื่อมข้อมูลข้ามแปลง" />;
  if (!observations.length) return <WorkspaceMessage title="ยังไม่มีประวัติภาพสำหรับแปลงนี้" body="เมื่อมีภาพที่ผ่านการตรวจคุณภาพ ประวัติการสังเกตจะแสดงที่นี่" />;
  if (terminated || [assets.error, changeState.error, photo.error].some((error) => error instanceof ApiError && TERMINAL_AUTH.has(error.code))) return <WorkspaceMessage title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" body="ระบบหยุดแสดงข้อมูลแปลงเพื่อปกป้องข้อมูลขององค์กร" login />;
  if (!selected) return <WorkspaceMessage title="ยังไม่มีภาพสำหรับแปลงนี้" body="ลองค้นหาข้อมูลดาวเทียมอีกครั้งเมื่อมีข้อมูลพร้อมใช้งาน" />;

  const latestAcquired = ordered[0];
  const latestEligible = ordered.find((item) => item.analysis_eligible);
  const latestMeasured = ordered.find((item) => item.analysis_ready);
  const archived = archivedPhoto(field.geometry, selected.acquired_at);
  // A quality note is the final word for its date: no loading state or NDVI legend shares the map bottom with it.
  const qualityNote = selected.status === "POOR_QUALITY" || selected.status === "UNAVAILABLE" || (!selected.analysis_eligible && selected.status === "USABLE");
  const raster = assets.rasterMeta && assets.raster ? { url: assets.raster, bounds: assets.rasterMeta.bounds } : undefined;
  // NDVI mode: a skeleton holds the map and legend until the image is actually drawn; the legend appears only then.
  // A failed NDVI request wins: no image, legend or skeleton under a "cannot show" note.
  const ndviFailed = mode === "ndvi" && !qualityNote && Boolean(assets.error);
  const showLegend = !ndviFailed && mode === "ndvi" && Boolean(raster) && imageState === "ready" && !qualityNote && !loading;
  const showSkeleton = mode === "ndvi" && !qualityNote && !showLegend && imageState !== "error" && !assets.error && (loading || Boolean(raster));
  const photoImage = mode === "photo" ? photo.image : undefined;
  const photoReady = Boolean(photoImage) && imageState === "ready";
  const changeReady = change?.status === "USABLE" && change.geometry?.coordinates.length ? change.geometry : null;
  const selectedState = selected.status === "POOR_QUALITY" ? "คุณภาพภาพต่ำ" : selected.status === "UNAVAILABLE" ? "ไม่มีภาพใช้งาน" : !selected.analysis_eligible ? "ประเมิน NDVI ไม่ได้" : selected.analysis_ready ? "วัด NDVI แล้ว" : selected.observation_id === latestAcquired?.observation_id ? "ภาพล่าสุด · พร้อมประเมิน" : "ภาพย้อนหลัง · พร้อมประเมิน";
  // One chip says where this date stands: a quality limit, or how far the NDVI measurement got.
  const statusChip = !selected.analysis_eligible ? selectedState : selected.analysis_ready ? "วัดสำเร็จและบันทึกแล้ว" : attempt === "measuring" ? "กำลังประเมิน" : attempt === "success" ? "วัดสำเร็จ" : attempt === "failed" ? "การประเมินครั้งล่าสุดไม่สำเร็จ" : selectedState;
  const supportNote = change?.status === "NOT_ASSESSABLE" ? `พื้นที่ร่วมที่ใช้วัดได้ ${(change.support.common_support_ratio * 100).toFixed(1)}% ของจุดวัดในแปลง ต่ำกว่าเกณฑ์ ${(change.support.minimum_required_ratio * 100).toFixed(1)}% จึงยังสรุปการเปลี่ยนแปลงไม่ได้` : null;
  const changeNotice = changeLayerNotice(change, before, changeState.loading, changeState.error);
  const trend = trendSummary(change, before, changeState.loading, changeState.error);

  return <div className={styles.analysis} data-map-surface="field" data-panel={panelOpen ? "open" : "closed"}>
    <header className={styles.fieldHeader}><div className={styles.head}><h1>{fieldTitle(field.name)}</h1><p>{Number(field.area_rai).toFixed(1)} ไร่</p></div><Timeline observations={ordered} selected={selected.observation_id} before={before?.observation_id} onSelect={setSelectedId} /><div className={styles.fieldDates}>{latestAcquired && latestAcquired === latestEligible && latestAcquired === latestMeasured ? <small>ภาพล่าสุด<br /><strong>{thaiDate(latestAcquired.acquired_at)}</strong></small> : <><small>ภาพล่าสุดที่ได้มา<br /><strong>{latestAcquired ? thaiDate(latestAcquired.acquired_at) : "—"}</strong></small><small>ล่าสุดที่พร้อมประเมิน<br /><strong>{latestEligible ? thaiDate(latestEligible.acquired_at) : "ยังไม่มี"}</strong></small><small>ล่าสุดที่วัด NDVI สำเร็จ<br /><strong>{latestMeasured ? thaiDate(latestMeasured.acquired_at) : "ยังไม่มี"}</strong></small></>}</div></header>
    <section className={styles.canvas} data-mode={mode} aria-label="ภาพวิเคราะห์แปลง"><p className="sr-only" role="status">{showSkeleton ? "กำลังโหลดภาพ NDVI" : ""}</p><SpatialEvidenceMap onImageStateChange={setImageState} field={field} credit={imageryCredit} creditsHostRef={creditsHostRef} overlayBefore={mode === "photo" ? photoImage : mode === "ndvi" && !assets.error ? raster : undefined} change={mode === "change" ? changeReady : null} fitFrame={`${mode}${changeNotice ? "-notice" : ""}${showLegend ? "-legend" : ""}${panelOpen ? "" : "-wide"}`} label={`${MODE_LABEL[mode]} ของแปลง ${field.name}`} renderKey={`${selected.observation_id}:${mode}:${(mode === "photo" ? photoImage?.bounds : assets.rasterMeta?.bounds)?.join(",") ?? "pending"}`} /><div className={styles.mapStack} data-map-avoid="top"><ModeControl mode={mode} setMode={setMode} />{!qualityNote && !showSkeleton && mode === "change" && loading ? <div className={styles.loading}>กำลังโหลดข้อมูลวันที่เลือก…</div> : null}{mode === "change" && changeNotice ? <ChangeLayerNotice notice={changeNotice} onRetry={changeState.retry} /> : null}{ndviFailed ? <div className={styles.quality} role="alert">{isQuotaExhausted(assets.error) ? QUOTA_EXHAUSTED_MESSAGE : "ยังแสดงภาพ NDVI ของวันที่นี้ไม่ได้"}</div> : null}{mode === "photo" ? <div className={styles.photoStatus} role={photo.state === "error" || (photoImage && imageState === "error") ? "alert" : "status"}>{photo.state === "error" ? photo.message : photoReady ? `ภาพจริง ${thaiDate(selected.acquired_at)}` : photoImage && imageState === "error" ? "แสดงภาพจริงไม่สำเร็จ" : "กำลังโหลดภาพจริง…"}</div> : null}{selected.status === "POOR_QUALITY" ? <div className={styles.quality}>ภาพวันที่เลือกมีเมฆปกคลุมสูง ({cloudLabel(selected.cloud_percent)}) ยังไม่ใช้คำนวณ NDVI</div> : null}{selected.status === "UNAVAILABLE" ? <div className={styles.quality}>ภาพวันที่เลือกยังไม่พร้อมใช้งาน</div> : null}{!selected.analysis_eligible && selected.status === "USABLE" ? <div className={styles.quality}>ยังยืนยันขอบเขตและแหล่งที่มาของภาพวันที่นี้ไม่ได้ จึงยังประเมิน NDVI ไม่ได้</div> : null}</div>{showLegend ? <div className={styles.legend} data-map-avoid="bottom"><strong>NDVI</strong><i aria-hidden="true" /><span>0.2　0.4　0.6　0.8+</span></div> : null}{showSkeleton ? <><div className={`${styles.mapSkeleton} as-skeleton`} aria-hidden="true" /><div className={`${styles.legend} ${styles.legendSkeleton}`} aria-hidden="true"><strong>กำลังโหลดภาพ NDVI</strong><i className="as-skeleton" aria-hidden="true" /><span className="as-skeleton" aria-hidden="true" /></div></> : null}<button type="button" className={styles.panelToggle} aria-expanded={panelOpen} aria-controls="field-result-panel" onClick={() => setPanelOpen((open) => !open)}>{panelOpen ? "ขยายแผนที่ ›" : "‹ แสดงผลวิเคราะห์"}</button></section>
    <aside className={styles.inspector} id="field-result-panel" aria-label="ผลของภาพที่เลือก"><div className={styles.selectedLine}><p>{thaiDate(selected.acquired_at)} · เมฆ {cloudLabel(selected.cloud_percent)}</p><span className={selected.status === "POOR_QUALITY" || (selected.analysis_eligible && !selected.analysis_ready && attempt === "failed") ? styles.statusClay : styles.statusNeutral}>{statusChip}</span></div><section className={styles.trendSummary} data-trend-state={trend.state} aria-live="polite"><small>แนวโน้มล่าสุด</small><h3>{trend.title}</h3>{trend.detail ? <p>{trend.detail}</p> : null}{trend.state === "ERROR" ? <button type="button" className={styles.primaryAction} onClick={changeState.retry}>ลองโหลดแนวโน้มอีกครั้ง</button> : null}</section><NdviGuidanceNote guidance={change?.guidance} heading="ควรทำ" actionsOnly /><dl><div><dt>NDVI ของภาพนี้</dt><dd>{assets.summary?.ndvi_mean.toFixed(2) ?? "—"}</dd></div><div><dt>เทียบครั้งก่อน</dt><dd className={styles.clay}>{change?.status === "USABLE" && change.ndvi_delta !== null ? `${change.ndvi_delta > 0 ? "↑" : change.ndvi_delta < 0 ? "↓" : "→"} ${Math.abs(change.ndvi_delta).toFixed(ndviDigits(change.ndvi_delta))}` : "—"}</dd></div><div><dt>พื้นที่ NDVI ลดลง</dt><dd>{change?.status === "USABLE" ? changedAreaLabel(change) ?? "—" : "—"}</dd></div></dl><NdviGuidanceNote guidance={assets.summary?.guidance} heading="ค่า NDVI นี้" />{before && selected.comparison_eligible ? <div className={styles.comparisonContext}><h3>เปรียบเทียบกับ</h3><p>{thaiDate(before.acquired_at)} → {thaiDate(selected.acquired_at)}</p>{changeState.loading ? <p className={styles.note}>กำลังตรวจพื้นที่ร่วมที่ใช้วัดได้…</p> : supportNote && mode !== "change" ? <p className={styles.note}>{supportNote}</p> : change?.status === "USABLE" ? <Link className={styles.primaryAction} href={`/fields/${field.id}/compare?before=${before.observation_id}&after=${selected.observation_id}`}>เปรียบเทียบภาพ</Link> : <p className={styles.note}>ยังไม่มีผลเปรียบเทียบที่ประเมินได้</p>}</div> : <p className={styles.note}>ยังไม่มีข้อมูลเพียงพอสำหรับเปรียบเทียบกับภาพก่อนหน้า</p>}<p className={styles.note}>แหล่งข้อมูล: {selected.source}</p>{archived ? <p className={styles.note}>{ARCHIVE_NDVI_NOTE}</p> : null}{assets.summary?.guidance ? null : <p className={styles.note}>ดาวเทียมบอกได้แค่ความเขียว ไม่บอกสาเหตุ</p>}<MapCreditsDetails hostRef={creditsHostRef} /></aside>
  </div>;
}

/** Field-only extent with a margin, shared by both panels so the two dates line up exactly. */
function fieldExtent(field: FieldBoundary): [number, number, number, number] {
  const [west, south, east, north] = fieldBounds(field);
  const padX = (east - west) * 0.08;
  const padY = (north - south) * 0.08;
  return [west - padX, south - padY, east + padX, north + padY];
}

/** Rings as SVG path data in a metre-like plane: longitude scaled by cos(latitude), latitude flipped. */
function ringsPath(rings: number[][][], x: (lon: number) => number, y: (lat: number) => number) {
  return rings.map((ring) => ring.map(([lon, lat], index) => `${index ? "L" : "M"}${x(lon)} ${y(lat)}`).join("") + "Z").join("");
}

function NdviPanel({ label, date, value, field, raster, state, decrease }: {
  label: string;
  date: string;
  value: string;
  field: FieldBoundary;
  raster: SpatialImage | undefined;
  state: string | null;
  decrease?: GeoJsonMultiPolygon | null;
}) {
  const [west, south, east, north] = fieldExtent(field);
  const scale = Math.cos(((south + north) / 2) * Math.PI / 180);
  const x = (lon: number) => (lon - west) * scale;
  const y = (lat: number) => north - lat;
  const clipId = `ndvi-clip-${label}`;
  const outline = ringsPath(field.geometry.coordinates, x, y);
  return <figure className={styles.ndviPanel} aria-label={`${label} ${thaiDate(date)} NDVI ${value}`}>
    <figcaption>
      <span><small>{label}</small> <strong>{thaiDate(date)}</strong></span>
      <output className={styles.ndviValue}>{value}</output>
    </figcaption>
    <div className={styles.ndviFrame}>
      <svg viewBox={`0 0 ${(east - west) * scale} ${north - south}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`ค่า NDVI ของแปลง ${field.name} วัน${label} ${thaiDate(date)}`}>
        <defs><clipPath id={clipId}><path clipRule="evenodd" d={outline} /></clipPath></defs>
        {raster ? <image href={raster.url} x={x(raster.bounds[0])} y={y(raster.bounds[3])} width={(raster.bounds[2] - raster.bounds[0]) * scale} height={raster.bounds[3] - raster.bounds[1]} preserveAspectRatio="none" clipPath={`url(#${clipId})`} /> : null}
        <path d={outline} fillRule="evenodd" className={styles.ndviOutline} />
        {decrease?.coordinates.map((polygon, index) => <path key={index} d={ringsPath(polygon, x, y)} fillRule="evenodd" className={styles.ndviDecrease} data-testid="ndvi-decrease-area" />)}
      </svg>
    </div>
    {state ? <p className={styles.ndviState} role="status">{state}</p> : null}
  </figure>;
}

export function CompareWorkspace({ field, observations, initialBefore, initialAfter }: { field: FieldBoundary; observations: Observation[]; initialBefore?: string; initialAfter?: string }) {
  const terminated = useProtectedWorkspaceTermination();
  const eligible = useMemo(() => [...observations].filter((item) => item.status === "USABLE" && item.comparison_eligible).sort((a, b) => new Date(b.acquired_at).getTime() - new Date(a.acquired_at).getTime()), [observations]);
  const after = eligible.find((item) => item.observation_id === initialAfter) ?? eligible[0];
  const before = eligible.find((item) => item.observation_id === initialBefore && after && new Date(item.acquired_at) < new Date(after.acquired_at)) ?? eligible.find((item) => after && new Date(item.acquired_at) < new Date(after.acquired_at));
  // NDVI only: no preview photos are requested, so each date costs three calls (summary, raster, image).
  const beforeAssets = useObservationAssets(field.id, before, "ndvi", false);
  const afterAssets = useObservationAssets(field.id, after, "ndvi", false);
  // The comparison itself carries the server's guidance and any area that should be visited.
  const compareChange = useObservationChange(field, before, after);
  if (observations.some((item) => item.field_id !== field.id)) return <WorkspaceMessage title="ข้อมูลตอบกลับไม่ตรงกับแปลงที่เลือก" body="ระบบหยุดแสดงข้อมูลเพื่อป้องกันการเชื่อมข้อมูลข้ามแปลง" />;
  if (terminated || [beforeAssets.assets.error, afterAssets.assets.error].some((error) => error instanceof ApiError && TERMINAL_AUTH.has(error.code))) return <WorkspaceMessage title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" body="ระบบหยุดแสดงข้อมูลแปลงเพื่อปกป้องข้อมูลขององค์กร" login />;
  if (!before || !after) return <div className={styles.compare}><section className={styles.insufficient}><Link className={styles.ndviBack} href={`/fields/${field.id}`}>← กลับไป{fieldTitle(field.name)}</Link><h1>ยังไม่มีภาพที่เหมาะสำหรับเปรียบเทียบ</h1><p>ต้องมีภาพอย่างน้อยสองครั้งที่ยืนยันแหล่งที่มาและผ่านเงื่อนไขการวิเคราะห์</p><Link href={`/fields/${field.id}`}>เลือกวันที่อื่น →</Link></section></div>;

  const panel = (label: string, day: Observation, value: Assets): { raster: SpatialImage | undefined; state: string | null } => {
    if (value.rasterMeta && value.raster) return { raster: { url: value.raster, bounds: value.rasterMeta.bounds }, state: null };
    if (!day.analysis_eligible) return { raster: undefined, state: "วันนี้วัด NDVI ไม่ได้" };
    if (value.error) return { raster: undefined, state: "โหลด NDVI ไม่สำเร็จ กรุณาเปิดหน้านี้อีกครั้ง" };
    return { raster: undefined, state: `กำลังโหลด NDVI ${label}…` };
  };
  const beforePanel = panel("ก่อน", before, beforeAssets.assets);
  const afterPanel = panel("ล่าสุด", after, afterAssets.assets);
  const beforeMean = beforeAssets.assets.summary?.ndvi_mean;
  const afterMean = afterAssets.assets.summary?.ndvi_mean;
  // The delta and any decrease area come only from an assessable server comparison on the common measured area.
  const usableChange = compareChange.change?.status === "USABLE" && compareChange.change.ndvi_delta !== null ? compareChange.change : null;
  const delta = usableChange?.ndvi_delta ?? null;
  const decrease = usableChange && (usableChange.changed_area_sqm ?? 0) > 0 && usableChange.geometry?.coordinates.length ? usableChange.geometry : null;
  // The verdict already says so when there is one; this covers an unassessable answer without guidance.
  const deltaNote = compareChange.change?.status === "NOT_ASSESSABLE" && !compareChange.change.guidance ? "เปรียบเทียบไม่ได้" : null;
  // A change that rounds to zero is shown unsigned: "0.000", never "−0.000".
  const deltaShown = delta == null ? null : Math.abs(delta).toFixed(ndviDigits(delta));
  const deltaSign = delta == null || Number(deltaShown) === 0 ? "" : delta > 0 ? "+" : "−";
  const deltaText = deltaShown == null ? "—" : `${deltaSign}${deltaShown}`;
  const archiveNote = [before, after].some((day) => archivedPhoto(field.geometry, day.acquired_at));

  const guidance = compareChange.change?.guidance;
  const level = afterAssets.assets.summary?.guidance;
  // The first next step is the coloured chip; any further steps follow as plain text.
  const [firstAction, ...otherActions] = guidance?.actions ?? [];
  const caution = level?.caution ?? guidance?.caution;

  return <div className={styles.compare}>
    <div className={styles.comparePage}>
      <Link className={styles.ndviBack} href={`/fields/${field.id}`}>← กลับไปแปลง</Link>
      <h1>เทียบสองวัน</h1>
      <p className={styles.compareField}>{fieldTitle(field.name)} · {Number(field.area_rai).toFixed(1)} ไร่</p>
      <div className={styles.compareCard}>
        <div className={styles.compareAnswer}>
          <div>
            {guidance ? <section className={styles.compareVerdict} data-tone={guidance.tone} data-guidance-code={guidance.code} aria-label={`เทียบสองครั้ง: ${guidance.title}`}>
              {firstAction ? <span className={styles.compareChip}>{firstAction}</span> : null}
              <h2>{guidance.title}</h2>
              <p>{guidance.meaning}</p>
              {otherActions.map((action) => <p key={action}>{action}</p>)}
            </section> : null}
            {compareChange.loading ? <p role="status">กำลังสรุปคำแนะนำจากการเปรียบเทียบ…</p> : null}
            {compareChange.error ? <p role="status">โหลดคำแนะนำจากการเปรียบเทียบไม่สำเร็จ <button type="button" className={styles.linkButton} onClick={compareChange.retry}>ลองอีกครั้ง</button></p> : null}
            {level ? <section aria-label={`ค่า NDVI ล่าสุด: ${level.title}`}>
              <p>ตอนนี้<strong>{level.title}</strong> · {level.meaning}</p>
              {level.tone === "watch" ? level.actions.map((action) => <p key={action}>{action}</p>) : null}
            </section> : null}
          </div>
          <div className={styles.ndviDelta} role="group" aria-label="ผลต่าง NDVI"><span>ค่าความเขียว (NDVI) เปลี่ยนไป</span><strong>{deltaText}</strong>{deltaNote ? <small>{deltaNote}</small> : null}</div>
        </div>
        <div className={styles.ndviPanels}>
          <NdviPanel label="ก่อน" date={before.acquired_at} value={beforeMean != null ? beforeMean.toFixed(2) : "—"} field={field} raster={beforePanel.raster} state={beforePanel.state} />
          <NdviPanel label="ล่าสุด" date={after.acquired_at} value={afterMean != null ? afterMean.toFixed(2) : "—"} field={field} raster={afterPanel.raster} state={afterPanel.state} decrease={decrease} />
        </div>
        <footer className={styles.ndviFooter}>
          <div className={styles.ndviLegend}><span>เขียวน้อย</span><i aria-hidden="true" /><span>เขียวมาก</span></div>
          {decrease ? <p className={styles.ndviDecreaseKey}><b aria-hidden="true" />กรอบสีส้ม = จุดที่ควรไปดู</p> : null}
          {caution ? <p>{caution}</p> : null}
        </footer>
      </div>
      {archiveNote ? <p className={styles.compareSource}>{ARCHIVE_NDVI_NOTE}</p> : null}
    </div>
  </div>;
}
