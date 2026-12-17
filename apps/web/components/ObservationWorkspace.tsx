"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch, apiFetchBlob } from "../lib/api";
import { ARCHIVE_NOTE, archivedPhoto } from "../lib/archivedPhoto";
import type { FieldBoundary, FieldChange, Observation, ObservationNdviSummary, ObservationRaster, User } from "../lib/types";
import { SpatialEvidenceMap } from "./SpatialEvidenceMap";
import styles from "./observation-workspace.module.css";

type Mode = "satellite" | "ndvi" | "change";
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

function measurementFreshness(latest: Observation | undefined, measured: Observation | undefined) {
  if (!latest || !measured) return "ยังไม่มีข้อมูลวัดสำเร็จ";
  const days = Math.max(0, Math.round((new Date(latest.acquired_at).getTime() - new Date(measured.acquired_at).getTime()) / 86_400_000));
  return days === 0 ? "ตรงกับภาพล่าสุด" : `${days} วันก่อนภาพล่าสุด`;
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

function useObservationAssets(fieldId: string, observation: Observation | undefined, mode: Mode) {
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
    if (observation.imagery_available) {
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
  }, [fieldId, identityKey, observation?.analysis_eligible, observation?.imagery_available, observation?.observation_id, observation?.status, queryClient]);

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

function ModeControl({ mode, setMode }: { mode: Mode; setMode: (mode: Mode) => void }) {
  return <div className={styles.modeControl} role="group" aria-label="ชั้นข้อมูล">{(["satellite", "ndvi", "change"] as Mode[]).map((item) => <button key={item} type="button" aria-pressed={mode === item} onClick={() => setMode(item)}>{item === "satellite" ? "ภาพดาวเทียม" : item === "ndvi" ? "NDVI" : "พื้นที่ NDVI ลดลง"}</button>)}</div>;
}

function Timeline({ observations, selected, before, onSelect }: { observations: Observation[]; selected: string; before?: string; onSelect: (id: string) => void }) {
  return <div className={styles.timeline} role="group" aria-label="ช่วงเวลาที่ใช้วิเคราะห์"><span>ช่วงเวลาที่ใช้วิเคราะห์</span><div className={styles.timelineDates}>{observations.slice(0, 8).reverse().map((item) => <button key={item.observation_id} type="button" data-observation-id={item.observation_id} data-current={item.observation_id === selected} data-before={item.observation_id === before} data-analysis-ready={item.analysis_ready} data-analysis-eligible={item.analysis_eligible} onClick={() => onSelect(item.observation_id)}><i aria-hidden="true" /><strong>{shortDate(item.acquired_at)}</strong><small>{item.observation_id === selected ? "เลือก" : item.status === "POOR_QUALITY" ? "เมฆสูง" : item.analysis_ready ? "วัดแล้ว" : item.analysis_eligible ? "พร้อมประเมิน" : "จำกัด"}</small></button>)}</div></div>;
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
      detail: "ยังไม่แสดงชั้นการเปลี่ยนแปลงจนกว่าจะโหลดผลวัดได้ กรุณาลองอีกครั้ง"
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
      detail: `จุดที่วัดได้ ${(change.support.common_support_ratio * 100).toFixed(1)}% ของจุดวัดในแปลง · พื้นที่ที่ลดลง ${change.changed_area_rai.toFixed(2)} ไร่`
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
    <span>{notice.detail}</span>
    {notice.state === "error" ? <button type="button" className={styles.primaryAction} onClick={onRetry}>ลองโหลดผลอีกครั้ง</button> : null}
  </div>;
}

function trendSummary(change: FieldChange | null, before: Observation | undefined, loading: boolean, error: unknown): { state: TrendState; title: string; detail: string } {
  if (!before) {
    return {
      state: "NO_COMPARISON",
      title: "ยังสรุปแนวโน้มไม่ได้",
      detail: "ต้องมีข้อมูลที่ใช้เปรียบเทียบได้อย่างน้อยสองช่วงเวลาก่อนจึงจะแสดงแนวโน้ม"
    };
  }
  if (error) {
    return {
      state: "ERROR",
      title: "โหลดแนวโน้มไม่สำเร็จ",
      detail: "ยังตรวจผลเปรียบเทียบของวันที่เลือกไม่ได้ กรุณาลองโหลดอีกครั้ง"
    };
  }
  if (loading && !change) {
    return {
      state: "PENDING",
      title: "กำลังตรวจแนวโน้มล่าสุด",
      detail: `กำลังเปรียบเทียบกับข้อมูลวันที่ ${thaiDate(before.acquired_at)} บนพื้นที่ร่วมที่ใช้วัดได้`
    };
  }
  if (!change) {
    return {
      state: "NO_COMPARISON",
      title: "ยังสรุปแนวโน้มไม่ได้",
      detail: "ยังไม่มีผลเปรียบเทียบที่ประเมินได้สำหรับวันที่เลือก"
    };
  }
  if (change.status === "NOT_ASSESSABLE") {
    return {
      state: "NOT_ASSESSABLE",
      title: "ข้อมูลยังไม่พอสำหรับสรุปแนวโน้ม",
      detail: "พื้นที่ร่วมที่ใช้วัดไม่ถึงเกณฑ์ จึงไม่แปลงข้อมูลที่ขาดให้เป็นศูนย์หรือสถานะปกติ"
    };
  }
  if (change.changed_area_sqm === null || change.changed_area_rai === null || change.ndvi_delta === null) {
    return {
      state: "NO_COMPARISON",
      title: "ยังสรุปแนวโน้มไม่ได้",
      detail: "ผลเปรียบเทียบที่ได้รับยังมีข้อมูลไม่ครบ ระบบจึงไม่ตีความค่าที่หายเป็นศูนย์"
    };
  }
  if (change.changed_area_sqm > 0) {
    return {
      state: "INSPECT",
      title: "พบพื้นที่ควรตรวจ",
      detail: `พบพื้นที่ NDVI ลดลงอย่างน้อย ${Math.abs(change.threshold).toFixed(2)} รวม ${changedAreaLabel(change)} เทียบกับ ${thaiDate(before.acquired_at)}`
    };
  }
  const delta = change.ndvi_delta;
  if (delta < 0) {
    return {
      state: "DECREASED",
      title: "NDVI ลดลงจากครั้งก่อน",
      detail: `ค่าเฉลี่ยบนพื้นที่ร่วมลดลง ${Math.abs(delta).toFixed(ndviDigits(delta))} แต่ยังไม่พบพื้นที่ที่ลดลงถึงเกณฑ์ ${Math.abs(change.threshold).toFixed(2)}`
    };
  }
  if (delta > 0) {
    return {
      state: "INCREASED",
      title: "NDVI เพิ่มขึ้นจากครั้งก่อน",
      detail: `ค่าเฉลี่ยบนพื้นที่ร่วมเพิ่มขึ้น ${delta.toFixed(ndviDigits(delta))} และยังไม่พบพื้นที่ที่ลดลงถึงเกณฑ์ ${Math.abs(change.threshold).toFixed(2)}`
    };
  }
  return {
    state: "UNCHANGED",
    title: "NDVI ใกล้เคียงครั้งก่อน",
    detail: "ค่าเฉลี่ยบนพื้นที่ร่วมไม่เปลี่ยนจากครั้งก่อนตามค่าที่ระบบคำนวณได้"
  };
}

function WorkspaceMessage({ title, body, login = false }: { title: string; body: string; login?: boolean }) {
  return <div className={styles.message} role="alert"><h1>{title}</h1><p>{body}</p>{login ? <Link href="/login">ไปหน้าเข้าสู่ระบบ</Link> : null}</div>;
}

export function FieldAnalysisWorkspace({ field, observations }: { field: FieldBoundary; observations: Observation[] }) {
  const terminated = useProtectedWorkspaceTermination();
  const ordered = useMemo(() => [...observations].sort((a, b) => new Date(b.acquired_at).getTime() - new Date(a.acquired_at).getTime()), [observations]);
  const comparisonEligible = ordered.filter((item) => item.status === "USABLE" && item.comparison_eligible);
  const [selectedId, setSelectedId] = useState(ordered[0]?.observation_id ?? "");
  useEffect(() => { if (!ordered.some((item) => item.observation_id === selectedId)) setSelectedId(ordered[0]?.observation_id ?? ""); }, [ordered, selectedId]);
  const selected = ordered.find((item) => item.observation_id === selectedId) ?? ordered[0];
  const before = comparisonEligible.find((item) => selected && new Date(item.acquired_at).getTime() < new Date(selected.acquired_at).getTime());
  const initialMode: Mode = before && selected?.status === "USABLE" && selected.analysis_eligible ? "change" : "satellite";
  const [mode, setMode] = useState<Mode>(initialMode);
  useEffect(() => { setMode(initialMode); }, [field.id]);
  const { assets, loading, attempt } = useObservationAssets(field.id, selected, mode);
  const changeState = useObservationChange(field, before, selected?.status === "USABLE" && selected.analysis_eligible ? selected : undefined);
  const change = changeState.change;
  if (observations.some((item) => item.field_id !== field.id)) return <WorkspaceMessage title="ข้อมูลตอบกลับไม่ตรงกับแปลงที่เลือก" body="ระบบหยุดแสดงข้อมูลเพื่อป้องกันการเชื่อมข้อมูลข้ามแปลง" />;
  if (!observations.length) return <WorkspaceMessage title="ยังไม่มีประวัติภาพสำหรับแปลงนี้" body="เมื่อมีภาพที่ผ่านการตรวจคุณภาพ ประวัติการสังเกตจะแสดงที่นี่" />;
  if (terminated || [assets.error, changeState.error].some((error) => error instanceof ApiError && TERMINAL_AUTH.has(error.code))) return <WorkspaceMessage title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" body="ระบบหยุดแสดงข้อมูลแปลงเพื่อปกป้องข้อมูลขององค์กร" login />;
  if (!selected) return <WorkspaceMessage title="ยังไม่มีภาพสำหรับแปลงนี้" body="ลองค้นหาข้อมูลดาวเทียมอีกครั้งเมื่อมีข้อมูลพร้อมใช้งาน" />;

  const latestAcquired = ordered[0];
  const latestEligible = ordered.find((item) => item.analysis_eligible);
  const latestMeasured = ordered.find((item) => item.analysis_ready);
  const freshness = measurementFreshness(latestAcquired, latestMeasured);
  const archived = archivedPhoto(field.geometry, selected.acquired_at);
  const preview = assets.preview ? { url: assets.preview, bounds: fieldBounds(field) as [number, number, number, number] } : archived ?? undefined;
  const raster = assets.rasterMeta && assets.raster ? { url: assets.raster, bounds: assets.rasterMeta.bounds } : undefined;
  const changeReady = change?.status === "USABLE" && change.geometry?.coordinates.length ? change.geometry : null;
  const spatialPreview = mode === "change" && !changeReady ? undefined : preview;
  const selectedState = selected.status === "POOR_QUALITY" ? "คุณภาพภาพต่ำ" : selected.status === "UNAVAILABLE" ? "ไม่มีภาพใช้งาน" : !selected.analysis_eligible ? "ประเมิน NDVI ไม่ได้" : selected.analysis_ready ? "วัด NDVI แล้ว" : selected.observation_id === latestAcquired?.observation_id ? "ภาพล่าสุด · พร้อมประเมิน" : "ภาพย้อนหลัง · พร้อมประเมิน";
  const attemptLabel = !selected.analysis_eligible ? "จำกัด" : selected.analysis_ready ? "วัดสำเร็จและบันทึกแล้ว" : attempt === "measuring" ? "กำลังประเมิน" : attempt === "success" ? "วัดสำเร็จ" : attempt === "failed" ? "การประเมินครั้งล่าสุดไม่สำเร็จ" : "พร้อมประเมิน";
  const supportNote = change?.status === "NOT_ASSESSABLE" ? `พื้นที่ร่วมที่ใช้วัดได้ ${(change.support.common_support_ratio * 100).toFixed(1)}% ของจุดวัดในแปลง ต่ำกว่าเกณฑ์ ${(change.support.minimum_required_ratio * 100).toFixed(1)}% จึงยังสรุปการเปลี่ยนแปลงไม่ได้` : null;
  const changeNotice = changeLayerNotice(change, before, changeState.loading, changeState.error);
  const trend = trendSummary(change, before, changeState.loading, changeState.error);

  return <div className={styles.analysis}>
    <aside className={styles.fieldRail}><h1>แปลง {field.name}</h1><p>{Number(field.area_rai).toFixed(1)} ไร่</p><div className={styles.railRule} /><small>ภาพล่าสุดที่ได้มา<br /><strong>{latestAcquired ? thaiDate(latestAcquired.acquired_at) : "—"}</strong></small><small>ล่าสุดที่พร้อมประเมิน<br /><strong>{latestEligible ? thaiDate(latestEligible.acquired_at) : "ยังไม่มี"}</strong></small><small>ล่าสุดที่วัด NDVI สำเร็จ<br /><strong>{latestMeasured ? thaiDate(latestMeasured.acquired_at) : "ยังไม่มี"}</strong><br />{freshness}</small><small>ประวัติภาพ {observations.length} ครั้ง</small></aside>
    <section className={styles.canvas} data-mode={mode} aria-label="ภาพวิเคราะห์แปลง"><SpatialEvidenceMap field={field} before={spatialPreview} overlayBefore={mode === "ndvi" ? raster : undefined} change={mode === "change" ? changeReady : null} fitFrame={mode === "change" && changeNotice ? "change" : "default"} label={`${mode === "ndvi" ? "NDVI" : mode === "change" ? "พื้นที่ NDVI ลดลง" : "ภาพดาวเทียม"} ของแปลง ${field.name}`} renderKey={`${selected.observation_id}:${mode}:${assets.rasterMeta?.bounds.join(",") ?? "pending"}`} /><div className={styles.scope}>← แปลง {field.name}<small>{Number(field.area_rai).toFixed(1)} ไร่</small></div><ModeControl mode={mode} setMode={setMode} />{mode === "ndvi" ? <div className={styles.legend}><strong>NDVI</strong><i aria-hidden="true" /><span>0.2　0.4　0.6　0.8+</span></div> : null}{loading || (changeState.loading && mode !== "change") ? <div className={styles.loading}>กำลังโหลดข้อมูลวันที่เลือก…</div> : null}{mode === "change" && changeNotice ? <ChangeLayerNotice notice={changeNotice} onRetry={changeState.retry} /> : null}{selected.status === "POOR_QUALITY" ? <div className={styles.quality}>ภาพวันที่เลือกมีเมฆปกคลุมสูง ({cloudLabel(selected.cloud_percent)}) แสดงภาพตัวอย่างได้ แต่ยังไม่ใช้คำนวณ NDVI</div> : null}{selected.status === "UNAVAILABLE" ? <div className={styles.quality}>ภาพวันที่เลือกยังไม่พร้อมใช้งาน</div> : mode === "satellite" && !selected.imagery_available && !archived ? <div className={styles.quality}>แสดงแผนที่ฐาน · ยังไม่มีภาพถ่ายดาวเทียมสำหรับวันที่เลือก</div> : null}{!selected.analysis_eligible && selected.status === "USABLE" ? <div className={styles.quality}>ยังยืนยันขอบเขตและแหล่งที่มาของภาพวันที่นี้ไม่ได้ จึงยังประเมิน NDVI ไม่ได้</div> : null}</section>
    <aside className={styles.inspector}><h2>แปลง {field.name}</h2><p>{thaiDate(selected.acquired_at)} · เมฆ {cloudLabel(selected.cloud_percent)}</p><span className={selected.status === "POOR_QUALITY" ? styles.statusClay : styles.statusNeutral}>{selectedState}</span><section className={styles.trendSummary} data-trend-state={trend.state} aria-live="polite"><small>แนวโน้มล่าสุด</small><h3>{trend.title}</h3><p>{trend.detail}</p>{trend.state === "ERROR" ? <button type="button" className={styles.primaryAction} onClick={changeState.retry}>ลองโหลดแนวโน้มอีกครั้ง</button> : null}</section><dl><div><dt>NDVI ของภาพนี้</dt><dd>{assets.summary?.ndvi_mean.toFixed(2) ?? "—"}</dd></div><div><dt>การเปลี่ยนแปลงบนพื้นที่ร่วม</dt><dd className={styles.clay}>{change?.status === "USABLE" && change.ndvi_delta !== null ? `${change.ndvi_delta > 0 ? "↑" : change.ndvi_delta < 0 ? "↓" : "→"} ${Math.abs(change.ndvi_delta).toFixed(ndviDigits(change.ndvi_delta))}` : "—"}</dd></div><div><dt>พื้นที่ NDVI ลดลง</dt><dd>{change?.status === "USABLE" ? changedAreaLabel(change) ?? "—" : "—"}</dd></div></dl>{before && selected.comparison_eligible ? <div className={styles.comparisonContext}><h3>เปรียบเทียบกับ</h3><p>{thaiDate(before.acquired_at)} → {thaiDate(selected.acquired_at)}</p>{changeState.loading ? <p className={styles.note}>กำลังตรวจพื้นที่ร่วมที่ใช้วัดได้…</p> : supportNote && mode !== "change" ? <p className={styles.note}>{supportNote}</p> : change?.status === "USABLE" ? <Link className={styles.primaryAction} href={`/fields/${field.id}/compare?before=${before.observation_id}&after=${selected.observation_id}`}>เปรียบเทียบภาพ</Link> : <p className={styles.note}>ยังไม่มีผลเปรียบเทียบที่ประเมินได้</p>}</div> : <p className={styles.note}>ยังไม่มีข้อมูลเพียงพอสำหรับเปรียบเทียบกับภาพก่อนหน้า</p>}<div className={styles.inspectorRule} /><h3>ข้อมูลภาพ</h3><dl className={styles.meta}><div><dt>ภาพที่เลือก</dt><dd>{thaiDate(selected.acquired_at)}</dd></div><div><dt>แหล่งข้อมูล</dt><dd>{selected.source}</dd></div><div><dt>สถานะการวิเคราะห์</dt><dd>{attemptLabel}</dd></div><div><dt>last-good</dt><dd>{latestMeasured ? `${thaiDate(latestMeasured.acquired_at)} · ${freshness}` : "ยังไม่มี"}</dd></div></dl>{archived ? <p className={styles.note}>{ARCHIVE_NOTE}</p> : null}<p className={styles.note}>ข้อมูลนี้แสดงการเปลี่ยนแปลงของสัญญาณพืชพรรณ และยังไม่สามารถระบุสาเหตุจากภาพดาวเทียมเพียงอย่างเดียว</p></aside>
    <Timeline observations={ordered} selected={selected.observation_id} before={before?.observation_id} onSelect={setSelectedId} />
  </div>;
}

export function CompareWorkspace({ field, observations, initialBefore, initialAfter }: { field: FieldBoundary; observations: Observation[]; initialBefore?: string; initialAfter?: string }) {
  const terminated = useProtectedWorkspaceTermination();
  const eligible = useMemo(() => [...observations].filter((item) => item.status === "USABLE" && item.comparison_eligible).sort((a, b) => new Date(b.acquired_at).getTime() - new Date(a.acquired_at).getTime()), [observations]);
  const after = eligible.find((item) => item.observation_id === initialAfter) ?? eligible[0];
  const before = eligible.find((item) => item.observation_id === initialBefore && after && new Date(item.acquired_at) < new Date(after.acquired_at)) ?? eligible.find((item) => after && new Date(item.acquired_at) < new Date(after.acquired_at));
  // Without both photos the satellite layer is only a basemap, so open on the measured result.
  const [mode, setMode] = useState<Mode>(before && after && ![before, after].every((item) => item.imagery_available || archivedPhoto(field.geometry, item.acquired_at)) ? "change" : "satellite");
  const [split, setSplit] = useState(50);
  const beforeAssets = useObservationAssets(field.id, before, mode);
  const afterAssets = useObservationAssets(field.id, after, mode);
  const changeState = useObservationChange(field, before, after);
  const change = changeState.change;
  if (observations.some((item) => item.field_id !== field.id)) return <WorkspaceMessage title="ข้อมูลตอบกลับไม่ตรงกับแปลงที่เลือก" body="ระบบหยุดแสดงข้อมูลเพื่อป้องกันการเชื่อมข้อมูลข้ามแปลง" />;
  if (terminated || [beforeAssets.assets.error, afterAssets.assets.error, changeState.error].some((error) => error instanceof ApiError && TERMINAL_AUTH.has(error.code))) return <WorkspaceMessage title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" body="ระบบหยุดแสดงหลักฐานเชิงพื้นที่เพื่อปกป้องข้อมูลขององค์กร" login />;
  if (!before || !after) return <div className={styles.compare}><div className={styles.compareCanvas}><SpatialEvidenceMap field={field} before={afterAssets.assets.preview ? { url: afterAssets.assets.preview, bounds: fieldBounds(field) } : undefined} label={`บริบทแปลง ${field.name} ข้อมูลยังไม่เพียงพอสำหรับเปรียบเทียบ`} renderKey={`insufficient:${field.id}`} /><Link className={styles.scope} href={`/fields/${field.id}`}>← {field.name}</Link><div className={styles.insufficient}><h1>ยังไม่มีภาพที่เหมาะสำหรับเปรียบเทียบ</h1><p>ต้องมีภาพอย่างน้อยสองครั้งที่ยืนยันแหล่งที่มาและผ่านเงื่อนไขการวิเคราะห์</p><Link href={`/fields/${field.id}`}>เลือกวันที่อื่น →</Link></div></div></div>;
  const preview = (value: Assets, day: Observation) => value.preview
    ? { url: value.preview, bounds: value.rasterMeta?.bounds ?? fieldBounds(field) }
    : archivedPhoto(field.geometry, day.acquired_at) ?? undefined;
  const beforePhoto = preview(beforeAssets.assets, before);
  const afterPhoto = preview(afterAssets.assets, after);
  const beforeRaster = beforeAssets.assets.rasterMeta && beforeAssets.assets.raster ? { url: beforeAssets.assets.raster, bounds: beforeAssets.assets.rasterMeta.bounds } : undefined;
  const afterRaster = afterAssets.assets.rasterMeta && afterAssets.assets.raster ? { url: afterAssets.assets.raster, bounds: afterAssets.assets.rasterMeta.bounds } : undefined;
  const supportText = change?.status === "NOT_ASSESSABLE" ? `พื้นที่ร่วมที่ใช้วัดได้ ${(change.support.common_support_ratio * 100).toFixed(1)}% ของจุดวัดในแปลง ต่ำกว่าเกณฑ์ ${(change.support.minimum_required_ratio * 100).toFixed(1)}% จึงไม่สรุปการเปลี่ยนแปลง` : null;
  const changeNotice = changeLayerNotice(change, before, changeState.loading, changeState.error);
  const loadingPair = beforeAssets.loading || afterAssets.loading;
  const uniformDemoPair = mode === "ndvi" && isSyntheticUniformPair(before, after, beforeAssets.assets.summary, afterAssets.assets.summary);
  const hasPair = mode === "ndvi"
    ? Boolean(!uniformDemoPair && beforeRaster && afterRaster)
    : mode === "change"
      ? Boolean(change?.status === "USABLE" && change.changed_area_sqm !== null && change.changed_area_sqm > 0 && change.geometry?.coordinates.length && beforePhoto && afterPhoto)
      : Boolean(beforePhoto && afterPhoto);
  const unavailable = mode === "ndvi"
    ? "ยังไม่มีชั้นข้อมูล NDVI ครบทั้งสองวันให้เลื่อนเปรียบเทียบ"
    : mode === "change"
      ? "ชั้นการเปลี่ยนแปลงพร้อมแล้ว · ยังไม่มีภาพดาวเทียมให้เลื่อนเปรียบเทียบ"
      : "แสดงแผนที่ฐาน · ยังไม่มีภาพถ่ายดาวเทียมครบทั้งสองวันให้เลื่อนเปรียบเทียบ";
  const expectedPair = mode === "ndvi" || (mode !== "change" && before.imagery_available && after.imagery_available);
  const failedPair = expectedPair && (beforeAssets.assets.error || afterAssets.assets.error);
  const pairStatus = loadingPair ? "กำลังโหลดภาพสำหรับเปรียบเทียบ…"
    : failedPair ? "โหลดภาพสำหรับเปรียบเทียบไม่สำเร็จ กรุณาลองเปิดหน้านี้อีกครั้ง"
    : unavailable;
  const measured = change?.status === "USABLE" ? change : null;
  const highlightsVisible = mode === "change" && Boolean(measured?.geometry?.coordinates.length);
  const spatialBefore = mode === "change" && !highlightsVisible ? undefined : beforePhoto;
  const spatialAfter = mode === "change" && !highlightsVisible ? undefined : afterPhoto;
  const archiveNote = [before, after].some((day) => archivedPhoto(field.geometry, day.acquired_at)) ? ARCHIVE_NOTE : null;
  const evidenceNote = mode === "change" && changeNotice ? null
    : changeState.loading ? "กำลังตรวจพื้นที่ร่วมที่ใช้วัดได้…"
    : changeState.error ? "โหลดผลเปรียบเทียบไม่สำเร็จ"
    : supportText ?? (highlightsVisible && measured
      ? `พื้นที่ที่ไฮไลต์คือพิกเซลบนพื้นที่ร่วมที่ค่า NDVI ลดลงอย่างน้อย ${Math.abs(measured.threshold).toFixed(2)} ส่วนสาเหตุต้องตรวจในแปลง`
      : "ค่า NDVI บอกการเปลี่ยนแปลงของพืชพรรณ ส่วนสาเหตุต้องตรวจในแปลง");
  return <div className={styles.compare}><div className={styles.compareCanvas} data-uniform-demo={uniformDemoPair}>
    <section className={styles.compareSummary} aria-label="สรุปการเปรียบเทียบ">
      <div className={styles.compareSummaryIntro}>
        <h1>เปรียบเทียบดัชนีพืชพรรณ (NDVI)</h1>
        <p>{before.source === after.source ? before.source + " · " : ""}เฉพาะพื้นที่ที่วัดได้ทั้งสองวัน</p>
      </div>
      <dl className={styles.compareMeasures}>
        {[{ day: before, value: change?.before_ndvi }, { day: after, value: change?.after_ndvi }].map(({ day, value }) => (
          <div className={styles.compareSummaryBlock} key={day.observation_id}>
            <dt>
              <time dateTime={day.acquired_at}>{thaiDate(day.acquired_at)}</time>
              {before.source !== after.source ? <small>{day.source}</small> : null}
            </dt>
            <dd>{change?.status === "USABLE" && value != null ? value.toFixed(ndviDigits(change.ndvi_delta)) : "—"}</dd>
          </div>
        ))}
      </dl>
      {uniformDemoPair ? <p className={styles.uniformNotice} role="note">ค่าจำลองเท่ากันทุกจุดที่วัดในแต่ละวัน จึงใช้แยกจุดที่เปลี่ยนมากกว่าส่วนอื่นของแปลงไม่ได้</p> : null}
    </section>
    <div className={styles.compareViewport} data-mode={mode}>
      <Link className={styles.scope} href={`/fields/${field.id}`}>← {field.name}</Link>
      <ModeControl mode={mode} setMode={setMode} />
      {!uniformDemoPair && (
        <SpatialEvidenceMap field={field} before={spatialBefore} after={spatialAfter}
          overlayBefore={mode === "ndvi" ? beforeRaster : undefined}
          overlayAfter={mode === "ndvi" ? afterRaster : undefined}
          change={mode === "change" ? measured?.geometry : null}
          split={split} fitFrame={mode === "change" && changeNotice ? "change" : "default"} label={`${mode === "change" ? "พื้นที่ NDVI ลดลง" : mode === "ndvi" ? "NDVI" : "ภาพดาวเทียม"} ของแปลง ${field.name}`} renderKey={`${before.observation_id}:${after.observation_id}:${mode}`} />
      )}
      {mode === "change" && changeNotice ? <ChangeLayerNotice notice={changeNotice} onRetry={changeState.retry} /> : null}
      {hasPair ? (
        <>
          <div className={styles.beforeLabel}><strong>ซีกซ้าย · ภาพก่อน</strong><span>{thaiDate(before.acquired_at)} · เมฆ {cloudLabel(before.cloud_percent)}</span></div>
          <div className={styles.afterLabel}><strong>ซีกขวา · ภาพล่าสุดที่เลือก</strong><span>{thaiDate(after.acquired_at)} · เมฆ {cloudLabel(after.cloud_percent)}</span></div>
          <label className={styles.swipe}>เลื่อนแนวกั้นระหว่างสองวัน
            <input type="range" min="10" max="90" value={split} onChange={(event) => setSplit(Number(event.target.value))}
              aria-label="เลื่อนเพื่อเปรียบเทียบภาพก่อนและภาพล่าสุด" />
          </label>
        </>
      ) : !uniformDemoPair && mode !== "change" ? <div className={styles.swipe} role="status">{pairStatus}</div> : mode === "change" && !changeNotice && !highlightsVisible ? <div className={styles.swipe} role="status">{pairStatus}</div> : null}
      {mode === "ndvi" && !uniformDemoPair && (beforeRaster || afterRaster) ? <div className={styles.legend}><strong>NDVI</strong><i aria-hidden="true" /><span>0.2　0.4　0.6　0.8+</span></div> : null}
    </div>
    {evidenceNote || archiveNote ? <div className={styles.uncertainty} data-credit-only={!evidenceNote} role="status">
      {[evidenceNote, archiveNote].filter(Boolean).join(" · ")}
      {evidenceNote && changeState.error ? <button type="button" className={styles.primaryAction} onClick={changeState.retry}>ลองโหลดผลอีกครั้ง</button> : null}
    </div> : null}
    <section className={styles.evidence} aria-labelledby="comparison-evidence-title">
      <h2 id="comparison-evidence-title">หลักฐานการเปลี่ยนแปลง</h2>
      <dl>
        <div><dt>การเปลี่ยนแปลง NDVI</dt><dd>{measured?.ndvi_delta?.toFixed(ndviDigits(measured.ndvi_delta)).replace(/^-(0\.0+)$/, "$1") ?? "—"}</dd></div>
        <div><dt>พื้นที่ที่ NDVI ลดลง{measured && `อย่างน้อย ${Math.abs(measured.threshold).toFixed(2)}`}</dt><dd>{measured ? changedAreaLabel(measured) ?? "—" : "—"}</dd></div>
        <div><dt>สัดส่วนจุดที่วัดได้ทั้งสองวัน</dt><dd>{change ? `${(change.support.common_support_ratio * 100).toFixed(1)}%` : "—"}</dd></div>
      </dl>
      {!uniformDemoPair && <Link href={`/fields/${field.id}`}>กลับไปแปลง {field.name}</Link>}
    </section>
  </div></div>;
}
