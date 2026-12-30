"use client";

import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError, apiFetch, isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE } from "../lib/api";
import { imageDate } from "../lib/imageDate";
import { takeNewField } from "../lib/newField";
import type { Observation, SatelliteSearch } from "../lib/types";
import { measuredQuery, unusableNote } from "./FieldEvidence";
import { mapWorkspaceStyles as styles } from "./MapWorkspaceShell";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);
/** The image itself cannot be measured: trying the same one again would not help. */
const UNMEASURABLE = new Set(["satellite_insufficient_quality", "satellite_no_data"]);

function problemText(error: unknown): string {
  if (isQuotaExhausted(error)) return QUOTA_EXHAUSTED_MESSAGE;
  if (error instanceof ApiError && error.status === 429) return "กดบ่อยเกินไป ลองใหม่อีกสักครู่";
  return "ยังวัดไม่สำเร็จ ลองอีกครั้ง";
}

/**
 * The answer of a field that was never measured. It finds the latest image and measures it in one
 * step: by itself right after the field is saved, or when the person presses the button.
 */
export function FirstResult({ fieldId, identityId, onTerminalAuth }: {
  fieldId: string;
  identityId: string;
  onTerminalAuth: () => void;
}) {
  const queryClient = useQueryClient();
  const mutationKey = ["first-result", identityId, fieldId];
  const first = useMutation({
    mutationKey,
    retry: false,
    /** Resolves to why only a newer image can help, or null once this one is measured. */
    mutationFn: async (): Promise<string | null> => {
      const found = await apiFetch<SatelliteSearch>(`/api/v1/fields/${fieldId}/satellite/search-latest`, { method: "POST" });
      queryClient.setQueryData(["satellite-latest", identityId, fieldId], found);
      const observations = await queryClient.fetchQuery({
        queryKey: ["observations", identityId, fieldId],
        queryFn: ({ signal }) => apiFetch<Observation[]>(`/api/v1/fields/${fieldId}/observations`, { signal }),
        retry: false,
        staleTime: 0
      });
      const newest = [...observations].sort((a, b) => Date.parse(b.acquired_at) - Date.parse(a.acquired_at));
      const clear = newest.find((item) => !unusableNote(item));
      if (!clear) {
        if (found.status === "temporarily_unavailable") {
          throw new ApiError(found.message_th, { status: null, code: "satellite_temporarily_unavailable", requestId: null });
        }
        return newest[0] ? `${unusableNote(newest[0])} รอภาพรอบใหม่` : "ยังไม่มีภาพดาวเทียมของแปลงนี้ รอภาพรอบใหม่";
      }
      try {
        await queryClient.fetchQuery(measuredQuery(queryClient, identityId, clear));
      } catch (error) {
        // Asking again would spend quota on the same image.
        if (error instanceof ApiError && UNMEASURABLE.has(error.code)) return `ภาพ ${imageDate(clear.acquired_at)} เห็นแปลงไม่ชัดพอจะวัด รอภาพรอบใหม่`;
        throw error;
      }
      // Waited for, so the button does not come back for a moment before the result.
      await queryClient.invalidateQueries({ queryKey: ["farm-inspection-overview", identityId] });
      return null;
    }
  });
  // Also true when the person left this field while it was being measured and came back.
  const busy = useIsMutating({ mutationKey }) > 0;
  const { mutate, error } = first;

  useEffect(() => {
    if (takeNewField(fieldId)) mutate();
  }, [fieldId, mutate]);
  useEffect(() => {
    if (error instanceof ApiError && AUTH_FAILURES.has(error.code)) onTerminalAuth();
  }, [error, onTerminalAuth]);

  const problem = first.isError ? problemText(error) : first.data;
  return (
    <section className={styles.verdict} data-attention="awaiting" aria-label="สรุปแปลงนี้" aria-busy={busy}>
      <h3>{busy ? "กำลังดูแปลงนี้…" : "ยังบอกไม่ได้"}</h3>
      <p role="status">
        {busy ? "กำลังหาภาพดาวเทียมล่าสุดและวัดความเขียวให้ รอสักครู่" : problem ?? "ยังไม่ได้วัดความเขียวของแปลงนี้"}
      </p>
      {busy ? <i className={`${styles.firstWait} as-skeleton`} aria-hidden="true" /> : first.data ? null : (
        <button type="button" className={styles.visitMark} onClick={() => mutate()}>{first.isError ? "ลองอีกครั้ง" : "วัดความเขียวของแปลงนี้"}</button>
      )}
    </section>
  );
}
