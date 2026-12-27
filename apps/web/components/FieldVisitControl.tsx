"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch } from "../lib/api";
import type { FarmInspectionOverviewItem, FieldVisit } from "../lib/types";
import { mapWorkspaceStyles as styles } from "./MapWorkspaceShell";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);

function visitProblem(error: unknown): string {
  const code = error instanceof ApiError ? error.code : "";
  if (code === "visit_not_current") return "มีผลใหม่ของแปลงนี้แล้ว กำลังอ่านผลล่าสุด";
  if (code === "forbidden") return "บัญชีนี้ดูได้อย่างเดียว";
  if (code === "rate_limited") return "กดบ่อยเกินไป ลองใหม่อีกสักครู่";
  return "บันทึกไม่สำเร็จ ลองอีกครั้ง";
}

/**
 * Says "I went to look" for the image this field is flagged for now, or takes it back (ADR-0018).
 * It changes only the mark: the measured drop stays as the satellite saw it.
 */
export function FieldVisitControl({
  overviewKey,
  fieldId,
  observationId,
  visited,
  onSaved,
  onTerminalAuth
}: {
  overviewKey: readonly unknown[];
  fieldId: string;
  observationId: string;
  visited: boolean;
  onSaved: () => void;
  onTerminalAuth: () => void;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: async (undo: boolean) => {
      const path = `/api/v1/fields/${fieldId}/observations/${observationId}/visit`;
      if (undo) {
        await apiFetch<void>(path, { method: "DELETE" });
        return null;
      }
      return (await apiFetch<FieldVisit>(path, { method: "POST" })).visited_at;
    },
    onSuccess: async (visitedAt) => {
      // An overview read that started before the save would bring the old mark back.
      await queryClient.cancelQueries({ queryKey: overviewKey });
      queryClient.setQueryData<FarmInspectionOverviewItem[]>(overviewKey, (items) => items?.map((item) =>
        item.field_id === fieldId && item.latest_observation_id === observationId
          ? { ...item, visited_at: visitedAt }
          : item));
      onSaved();
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (AUTH_FAILURES.has(error.code)) onTerminalAuth();
      if (error.code === "visit_not_current") void queryClient.invalidateQueries({ queryKey: overviewKey });
    }
  });

  return (
    <div className={styles.visit}>
      <button
        // Two buttons, not one that changes meaning: a double press never undoes itself.
        key={visited ? "undo" : "mark"}
        type="button"
        className={visited ? styles.visitUndo : styles.visitMark}
        disabled={save.isPending}
        onClick={() => save.mutate(visited)}
      >
        {save.isPending ? "กำลังบันทึก…" : visited ? "ยกเลิก ยังไม่ได้ไปดู" : <><span aria-hidden="true">✓</span> ไปดูแล้ว</>}
      </button>
      {save.isError ? <p role="alert">{visitProblem(save.error)}</p> : null}
    </div>
  );
}
