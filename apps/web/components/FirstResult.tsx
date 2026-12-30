"use client";

import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError, apiFetch, isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE } from "../lib/api";
import { imageDate } from "../lib/imageDate";
import { takeNewField } from "../lib/newField";
import type { FarmInspectionOverviewItem, Observation, SatelliteSearch } from "../lib/types";
import { measuredQuery, unmeasurable, unusableNote } from "./FieldEvidence";
import { mapWorkspaceStyles as styles } from "./MapWorkspaceShell";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);

function problemText(error: unknown): string {
  if (isQuotaExhausted(error)) return QUOTA_EXHAUSTED_MESSAGE;
  if (error instanceof ApiError && error.status === 429) return "กดบ่อยเกินไป ลองใหม่อีกสักครู่";
  return "ยังวัดไม่สำเร็จ ลองอีกครั้ง";
}

/** How far back an earlier image may be to compare with, and how many images one run may measure. */
const COMPARE_DAYS = 45;
const MAX_MEASURED = 3;
/** Up to this much cloud in the whole scene a field is usually visible; cloudier images are tried last. */
const LIKELY_CLEAR_PERCENT = 30;

/** Newest first among the likely clear images, then the rest from the least cloudy. */
function byChance(newest: Observation[]): Observation[] {
  const cloud = (item: Observation) => item.cloud_percent ?? 100;
  const likely = newest.filter((item) => cloud(item) <= LIKELY_CLEAR_PERCENT);
  const rest = newest.filter((item) => cloud(item) > LIKELY_CLEAR_PERCENT).sort((a, b) => cloud(a) - cloud(b));
  return [...likely, ...rest];
}

const utcDay = (item: Observation) => item.acquired_at.slice(0, 10);

/**
 * The answer of a field that cannot be compared yet. One run finds the latest image and an earlier
 * one and measures both: by itself right after the field is saved, or when the person asks.
 */
export function FirstResult({ fieldId, identityId, item, ready, canManage, onTerminalAuth }: {
  fieldId: string;
  identityId: string;
  item: FarmInspectionOverviewItem;
  /** False until the person's rights and the field's source are known: demo data is never searched. */
  ready: boolean;
  /** Finding earlier images needs the right to manage the field. */
  canManage: boolean;
  onTerminalAuth: () => void;
}) {
  const queryClient = useQueryClient();
  const mutationKey = ["first-result", identityId, fieldId];
  const { mutate } = useMutation({
    mutationKey,
    retry: false,
    /** Resolves to why only a newer image can help, or null once two dates are measured. */
    mutationFn: async (): Promise<string | null> => {
      const found = await apiFetch<SatelliteSearch>(`/api/v1/fields/${fieldId}/satellite/search-latest`, { method: "POST" });
      queryClient.setQueryData(["satellite-latest", identityId, fieldId], found);
      let historyError: unknown = null;
      const lookBack = canManage && found.status === "available";
      if (lookBack) {
        const end = found.acquisition.acquired_at;
        const start = new Date(Date.parse(end) - COMPARE_DAYS * 86_400_000).toISOString();
        try {
          await apiFetch(`/api/v1/fields/${fieldId}/observations/backfill`, { method: "POST", body: JSON.stringify({ start_at: start, end_at: end }) });
        } catch (error) {
          // The latest image is still worth measuring on its own.
          historyError = error;
        }
      }
      const observations = await queryClient.fetchQuery({
        queryKey: ["observations", identityId, fieldId],
        queryFn: ({ signal }) => apiFetch<Observation[]>(`/api/v1/fields/${fieldId}/observations`, { signal }),
        retry: false,
        staleTime: 0
      });
      const newest = [...observations].sort((a, b) => Date.parse(b.acquired_at) - Date.parse(a.acquired_at));
      const clear = newest.filter((entry) => !unusableNote(entry));
      if (!clear.length) {
        if (found.status === "temporarily_unavailable") {
          throw new ApiError(found.message_th, { status: null, code: "satellite_temporarily_unavailable", requestId: null });
        }
        return newest[0] ? `${unusableNote(newest[0])} รอภาพรอบใหม่` : "ยังไม่มีภาพดาวเทียมของแปลงนี้ รอภาพรอบใหม่";
      }

      const measuredDays = new Set<string>();
      let tried = 0;
      let failure: unknown = null;
      for (const entry of byChance(clear)) {
        if (measuredDays.size === 2 || tried === MAX_MEASURED) break;
        // Two pictures of one pass are not two dates.
        if (measuredDays.has(utcDay(entry))) continue;
        tried += 1;
        try {
          await queryClient.fetchQuery(measuredQuery(queryClient, identityId, entry));
          measuredDays.add(utcDay(entry));
        } catch (error) {
          // An unclear image is skipped for an earlier one; anything else ends the run.
          if (unmeasurable(error)) continue;
          failure = error;
          break;
        }
      }
      // Waited for, so the button does not come back for a moment before the result.
      if (measuredDays.size) await queryClient.invalidateQueries({ queryKey: ["farm-inspection-overview", identityId] });
      if (failure) throw failure;
      if (measuredDays.size === 2) return null;
      if (historyError) throw historyError;
      // Only a search that ran may say that there is no earlier image.
      if (measuredDays.size && !lookBack) return "รออีกภาพมาเทียบ";
      if (measuredDays.size) return "ยังไม่มีภาพก่อนหน้าที่ชัดพอจะเทียบ รอภาพรอบใหม่";
      return `ภาพ ${imageDate(clear[0].acquired_at)} เห็นแปลงไม่ชัดพอจะวัด รอภาพรอบใหม่`;
    }
  });
  // Read from the shared record, so leaving this field and coming back keeps the wait or the reason.
  const run = useMutationState({ filters: { mutationKey }, select: (mutation) => mutation.state }).at(-1);
  const busy = run?.status === "pending";
  const failed = run?.status === "error";
  const reason = run?.status === "success" ? run.data as string | null : null;
  const error = run?.error;

  useEffect(() => {
    if (ready && takeNewField(fieldId)) mutate();
  }, [fieldId, mutate, ready]);
  useEffect(() => {
    if (error instanceof ApiError && AUTH_FAILURES.has(error.code)) onTerminalAuth();
  }, [error, onTerminalAuth]);

  const measured = item.status === "FIRST_OBSERVATION";
  const title = measured ? item.level_guidance?.title ?? "วัดได้แล้ว" : busy ? "กำลังดูแปลงนี้…" : "ยังบอกไม่ได้";
  const status = busy
    ? measured ? "กำลังหาภาพก่อนหน้ามาเทียบ รอสักครู่" : "กำลังหาภาพดาวเทียมและวัดความเขียวให้ รอสักครู่"
    : failed ? problemText(error) : reason ?? (measured ? "รออีกภาพมาเทียบ" : "ยังไม่ได้วัดความเขียวของแปลงนี้");
  return (
    <section className={styles.verdict} data-attention="awaiting" aria-label="สรุปแปลงนี้" aria-busy={busy}>
      <h3>{title}</h3>
      {measured && item.latest_acquired_at ? <p>วัดจากภาพ {imageDate(item.latest_acquired_at)}</p> : null}
      <p role="status">{status}</p>
      {busy ? <i className={`${styles.firstWait} as-skeleton`} aria-hidden="true" /> : reason || !ready || (measured && !canManage) ? null : (
        <button type="button" className={styles.visitMark} onClick={() => mutate()}>
          {failed ? "ลองอีกครั้ง" : measured ? "หาภาพก่อนหน้ามาเทียบ" : "วัดความเขียวของแปลงนี้"}
        </button>
      )}
    </section>
  );
}
