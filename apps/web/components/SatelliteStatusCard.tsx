"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Button } from "./Button";
import { ApiError, apiFetch } from "../lib/api";
import type { SatelliteLatest, SatelliteSearch } from "../lib/types";
import { Card } from "./Primitives";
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
      // A new image also belongs in the list of dates.
      void queryClient.invalidateQueries({ queryKey: ["observations", identityId, fieldId] });
      void queryClient.invalidateQueries({ queryKey: ["farm-inspection-overview", identityId] });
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
  const requestError = search.error ?? (search.data ? null : latest.error);
  const unavailable = search.isError || (!search.data && latest.isError) || result?.status === "temporarily_unavailable";

  useEffect(() => {
    const error = search.error ?? latest.error;
    if (error instanceof ApiError && AUTH_FAILURES.has(error.code)) onTerminalAuth();
  }, [latest.error, onTerminalAuth, search.error]);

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
          <h2 className="text-xl font-bold text-[var(--as-ink)]">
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
            disabled={search.isPending}
          >
            {search.isPending ? "กำลังหาภาพ…" : "หาภาพล่าสุด"}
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
