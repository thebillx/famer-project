"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { ApiError, apiFetch } from "../lib/api";
import type { SatelliteLatest, SatelliteNdviSummary, SatelliteSearch } from "../lib/types";
import { NdviGuidanceNote } from "./NdviGuidanceNote";
import { Badge, Card } from "./Primitives";
import styles from "./map-workspace.module.css";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);

export function SatelliteStatusCard({
  className = "",
  fieldId,
  identityId,
  onTerminalAuth
}: {
  className?: string;
  fieldId: string;
  identityId: string;
  onTerminalAuth: () => void;
}) {
  const queryClient = useQueryClient();
  const ndviEpoch = useRef(0);
  const [ndviSummary, setNdviSummary] = useState<SatelliteNdviSummary | null>(null);
  const [ndviError, setNdviError] = useState<unknown>(null);
  const [ndviPending, setNdviPending] = useState(false);
  const latestQueryKey = ["satellite-latest", identityId, fieldId] as const;
  const latest = useQuery({
    queryKey: latestQueryKey,
    queryFn: () => apiFetch<SatelliteLatest>(`/api/v1/fields/${fieldId}/satellite/latest`),
    enabled: Boolean(fieldId && identityId),
    retry: false
  });
  const search = useMutation({
    mutationFn: () =>
      apiFetch<SatelliteSearch>(`/api/v1/fields/${fieldId}/satellite/search-latest`, {
        method: "POST"
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(latestQueryKey, data);
    },
    retry: false
  });
  const result = search.data ?? latest.data;
  const demoAvailable =
    result?.status === "available" && result.acquisition.provider === "agriscope-demo";
  const cachedRealAvailable =
    result?.status === "available" &&
    result.acquisition.provider === "cdse_stac" &&
    result.message_th === "พบ Sentinel-2 จริงที่เก็บไว้ล่วงหน้าสำหรับสาธิต";
  const offlineDemoAvailable = demoAvailable || cachedRealAvailable;
  const acquisitionId = result?.status === "available" ? result.acquisition.item_id : null;
  const requestError = search.error ?? (search.data ? null : latest.error);
  const unavailable = search.isError || (!search.data && latest.isError) || result?.status === "temporarily_unavailable";

  useEffect(() => {
    const error = search.error ?? latest.error;
    if (error instanceof ApiError && AUTH_FAILURES.has(error.code)) onTerminalAuth();
  }, [latest.error, onTerminalAuth, search.error]);

  useEffect(() => {
    ndviEpoch.current += 1;
    setNdviSummary(null);
    setNdviError(null);
    setNdviPending(false);
  }, [fieldId, acquisitionId]);

  useEffect(() => () => {
    ndviEpoch.current += 1;
  }, []);

  async function loadNdviSummary() {
    const epoch = ndviEpoch.current + 1;
    ndviEpoch.current = epoch;
    setNdviSummary(null);
    setNdviError(null);
    setNdviPending(true);
    try {
      const summary = await apiFetch<SatelliteNdviSummary>(
        `/api/v1/fields/${fieldId}/satellite/ndvi-summary`
      );
      if (ndviEpoch.current === epoch) setNdviSummary(summary);
    } catch (error) {
      if (ndviEpoch.current === epoch) setNdviError(error);
    } finally {
      if (ndviEpoch.current === epoch) setNdviPending(false);
    }
  }

  // Saved imagery has nothing to search for: say only when it was taken, how clear it is, and its source.
  if (!unavailable && result?.status === "available" && offlineDemoAvailable) {
    const { acquired_at: acquiredAt, cloud_cover_percent: cloud } = result.acquisition;
    return (
      <section className={styles.imageFacts} aria-label="ภาพที่ใช้ดูแปลงนี้">
        <h3>{demoAvailable ? "ข้อมูลที่ใช้ดูแปลงนี้" : "ภาพที่ใช้ดูแปลงนี้"}</h3>
        {demoAvailable ? <p><strong>ข้อมูลจำลอง · ไม่ใช่ภาพจริง</strong></p> : null}
        <dl className={styles.metricList}>
          <div className={styles.metricRow}>
            <dt>{demoAvailable ? "วันที่สมมติ" : "ถ่ายเมื่อ"}</dt>
            <dd>{formatThaiDay(acquiredAt)}</dd>
          </div>
          <div className={styles.metricRow}>
            <dt>เมฆในภาพ</dt>
            <dd>{cloud === null ? "ไม่มีข้อมูล" : cloud < 0.5 ? "แทบไม่มี" : `${cloud.toFixed(0)}%`}</dd>
          </div>
          {demoAvailable ? null : (
            <div className={styles.metricRow}>
              <dt>ถ่ายโดย</dt>
              <dd>ดาวเทียม Sentinel-2</dd>
            </div>
          )}
        </dl>
        {demoAvailable ? null : (
          <p>เป็นภาพจริงที่เก็บไว้เป็นตัวอย่าง ไม่ใช่ภาพวันนี้ เส้นแปลงใช้ดูภาพเท่านั้น ไม่ใช่แนวเขตที่ดินตามโฉนด</p>
        )}
      </section>
    );
  }

  return (
    <Card premium className={`p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Badge tone="satellite">
            ข้อมูลดาวเทียม
          </Badge>
          <h2 className="mt-3 text-xl font-bold text-[var(--as-ink)]">
            ภาพดาวเทียมล่าสุด
          </h2>
          <p className="mt-1 text-sm text-[var(--as-ink-muted)]">
            ค้นหาภาพจากดาวเทียม Sentinel-2 ของแปลงนี้
          </p>
        </div>
        {!latest.isLoading ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => search.mutate()}
            disabled={search.isPending || ndviPending}
          >
            {search.isPending ? "กำลังตรวจสอบ..." : "ตรวจสอบภาพดาวเทียมล่าสุด"}
          </Button>
        ) : null}
      </div>

      <div className="mt-5 rounded-[var(--as-radius-lg)] border border-[var(--as-border)] bg-[var(--as-blue-soft)] p-4" aria-live="polite">
        {latest.isLoading ? <p className="text-[var(--as-ink-muted)]">กำลังโหลดสถานะดาวเทียม...</p> : null}
        {unavailable ? (
          <p role="alert" className="font-semibold text-[var(--as-warning)]">
            {satelliteErrorCopy(requestError)}
          </p>
        ) : null}
        {!unavailable && result?.status === "available" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-lg font-bold text-[var(--as-ink)]">
                พบภาพล่าสุด
              </p>
            </div>
            <div data-acquisition-facts className="grid gap-3 md:grid-cols-2">
              <Info
                label="ถ่ายเมื่อ"
                value={formatThaiDate(result.acquisition.acquired_at)}
              />
              <Info
                label="เมฆในภาพ"
                value={
                  result.acquisition.cloud_cover_percent === null
                    ? "ไม่มีข้อมูลเมฆ"
                    : `${result.acquisition.cloud_cover_percent.toFixed(1)}%`
                }
              />
              <Info label="ถ่ายโดย" value="ดาวเทียม Sentinel-2" />
              <Info
                label="ค้นหาเมื่อ"
                value={formatThaiDate(result.searched_at)}
              />
            </div>
            <details className="text-sm text-[var(--as-ink-muted)]">
              <summary className="cursor-pointer font-semibold text-[var(--as-primary)]">
                รหัสภาพต้นทาง
              </summary>
              <p className="mt-1 break-all">{result.acquisition.item_id}</p>
            </details>
            <div className="border-t border-[var(--as-border)] pt-4">
              <div className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void loadNdviSummary()}
                  disabled={ndviPending}
                  isLoading={ndviPending}
                  loadingLabel="กำลังคำนวณ NDVI…"
                >
                  ดูสรุป NDVI
                </Button>
              </div>
              <p className="mt-2 text-sm text-[var(--as-ink-muted)]">
                ระบบจะเรียกค่าสถิติเมื่อคุณกดเท่านั้น เพื่อควบคุมเวลาและปริมาณการใช้งานผู้ให้บริการ
              </p>
              {ndviError ? (
                <p role="alert" className="mt-3 font-semibold text-[var(--as-warning)]">
                  {satelliteNdviErrorCopy(ndviError)}
                </p>
              ) : null}
              {ndviSummary ? (
                <section
                  aria-label="สรุป NDVI ของแปลง"
                  className="mt-4 rounded-[var(--as-radius-lg)] border border-[var(--as-border)] bg-white p-4"
                >
                  <h3 className="font-bold text-[var(--as-ink)]">สรุปค่าความต่างการสะท้อนแสง NDVI</h3>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <Info label="NDVI เฉลี่ย" value={formatNdvi(ndviSummary.ndvi_mean)} />
                    <Info
                      label="ช่วงค่าที่พบ"
                      value={`${formatNdvi(ndviSummary.ndvi_min)} ถึง ${formatNdvi(ndviSummary.ndvi_max)}`}
                    />
                    <Info
                      label="พิกเซลที่ใช้ได้"
                      value={`${(ndviSummary.valid_pixel_ratio * 100).toFixed(1)}%`}
                    />
                  </div>
                  <div className="mt-3">
                    <NdviGuidanceNote guidance={ndviSummary.guidance} heading="ค่า NDVI นี้" />
                  </div>
                  <p className="mt-3 text-sm text-[var(--as-ink-muted)]">
                    คำนวณจาก Sentinel-2 Level-2A ในวัน UTC ของภาพล่าสุด ({formatThaiDate(ndviSummary.acquired_at)})
                  </p>
                  <p className="mt-1 text-sm text-[var(--as-ink-muted)]">
                    อัลกอริทึม: {ndviSummary.algorithm_version}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[var(--as-ink-muted)]">
                    ค่าดัชนีช่วยเปรียบเทียบการสะท้อนแสงของพืช ไม่ใช่การวินิจฉัย
                  </p>
                </section>
              ) : null}
            </div>
          </div>
        ) : null}
        {!unavailable && result?.status === "no_data" ? (
          <p className="font-semibold text-[var(--as-ink-muted)]">ข้อมูลยังไม่เพียงพอ: ยังไม่พบภาพ Sentinel-2 ที่ตรงกับเงื่อนไขในช่วงเวลาที่ค้นหา</p>
        ) : null}
        {!unavailable && result?.status === "not_searched" ? (
          <div>
            <p className="font-semibold text-[var(--as-ink)]">ยังไม่มีผลการค้นหาดาวเทียมที่บันทึกไว้</p>
            <p className="mt-1 text-sm text-[var(--as-ink-muted)]">
              เริ่มตรวจสอบเมื่อพร้อม ระบบจะแสดงเฉพาะข้อมูลประกอบภาพที่ค้นพบ
            </p>
          </div>
        ) : null}
        {!latest.isLoading && !result && !unavailable ? (
          <p className="text-[var(--as-ink-muted)]">ยังไม่มีการตรวจสอบภาพดาวเทียมล่าสุด</p>
        ) : null}
      </div>
    </Card>
  );
}

function satelliteErrorCopy(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return "มีคำขอตรวจสอบข้อมูลดาวเทียมมากเกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง";
  }
  return "ยังไม่สามารถตรวจสอบข้อมูลดาวเทียมได้ กรุณาลองใหม่ภายหลัง";
}

function satelliteNdviErrorCopy(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return "มีคำขอสถิติดาวเทียมมากเกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง";
    }
    if (error.code === "satellite_not_searched") {
      return "กรุณาตรวจสอบภาพดาวเทียมล่าสุดก่อนขอสรุป NDVI";
    }
    if (error.code === "satellite_no_data") {
      return "ยังไม่มีพิกเซลที่ใช้คำนวณ NDVI ได้สำหรับวันที่เลือก";
    }
    if (error.code === "satellite_insufficient_quality") {
      return "ข้อมูลครั้งนี้ครอบคลุมแปลงไม่เพียงพอสำหรับสรุป NDVI";
    }
    if (error.code === "satellite_request_too_large") {
      return "ขอบเขตแปลงกว้างเกินไปสำหรับคำนวณ NDVI ในครั้งเดียว";
    }
  }
  return "ยังไม่สามารถคำนวณสรุป NDVI ได้ กรุณาลองใหม่ภายหลัง";
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[var(--as-radius-md)] bg-white/70 p-3">
      <p className="text-xs font-bold uppercase text-[var(--as-ink-muted)]">{label}</p>
      <p className="as-number mt-1 font-bold text-[var(--as-ink)]">{value}</p>
    </div>
  );
}

function formatThaiDate(value: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok"
  }).format(new Date(value));
}

function formatThaiDay(value: string): string {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" }).format(new Date(value));
}

function formatNdvi(value: number): string {
  return value.toFixed(3);
}
