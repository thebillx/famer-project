"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { EmptyState, FormInput, LoadingBlock } from "./Primitives";

// Identity and role queries stay put after a save or delete: refetching them would blank the form.
const KEEP_ON_WRITE = new Set(["current-user", "organizations", "organization-members"]);
const refreshRecords = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.invalidateQueries({ predicate: (query) => !KEEP_ON_WRITE.has(String(query.queryKey[0])) });

export type RecordValues = { name: string; province?: string | null };

/**
 * Rename or delete one area or field in a box over the map. The API decides ownership and role;
 * this box only hides the controls from accounts that cannot manage.
 */
export function RecordSettings({
  kind,
  record,
  canManage,
  permissionPending,
  permissionError,
  withProvince = false,
  save,
  remove,
  onClose,
  onDeleted
}: {
  kind: "พื้นที่" | "แปลง";
  record: { name: string; province?: string | null };
  canManage: boolean;
  permissionPending: boolean;
  permissionError: boolean;
  withProvince?: boolean;
  save: (values: RecordValues) => Promise<unknown>;
  remove: () => Promise<unknown>;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Null until typed in: a box drawn again (the account is checked after the connection returns)
  // must show the saved name, not an older one that a second save would bring back.
  const [typedName, setTypedName] = useState<string | null>(null);
  const [typedProvince, setTypedProvince] = useState<string | null>(null);
  const name = typedName ?? record.name;
  const province = typedProvince ?? record.province ?? "";
  const [confirming, setConfirming] = useState(false);
  // A background re-check of the role briefly reports "cannot manage"; keep the last settled answer meanwhile.
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    if (!permissionPending) setAllowed(canManage);
  }, [canManage, permissionPending]);
  // The browser's own modal: focus stays inside, Escape closes it, and focus returns to the opener.
  // A layout effect, because its cleanup runs while the box is still on the page: closing it after
  // removal would not give focus back.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  const saveRecord = useMutation({
    mutationFn: () => save(withProvince ? { name: name.trim(), province: province.trim() || null } : { name: name.trim() }),
    onSuccess: () => refreshRecords(queryClient)
  });
  const deleteRecord = useMutation({
    mutationFn: remove,
    onSuccess: async () => {
      onDeleted();
      await refreshRecords(queryClient);
    }
  });

  const unchanged = name.trim() === record.name && (!withProvince || (province.trim() || null) === (record.province ?? null));
  const busy = saveRecord.isPending || deleteRecord.isPending;

  let body: React.ReactNode;
  if (permissionError) {
    body = <EmptyState title="ยังตรวจสอบสิทธิ์ไม่ได้" description="ตรวจสอบการเชื่อมต่อ แล้วลองอีกครั้ง" role="alert" />;
  } else if (allowed === null) {
    body = <LoadingBlock label={`กำลังเปิดข้อมูล${kind}…`} />;
  } else if (!allowed) {
    body = <EmptyState title="บัญชีนี้ดูได้อย่างเดียว" description={`ต้องมีสิทธิ์ผู้จัดการแปลงขึ้นไปจึงจะแก้ไขหรือลบ${kind}ได้`} />;
  } else {
    body = (
      <div className="space-y-4">
        <div>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim() || unchanged || busy || saveRecord.isSuccess) return;
              saveRecord.mutate();
            }}
          >
            <FormInput
              label={`ชื่อ${kind}`}
              value={name}
              onChange={(event) => { setTypedName(event.target.value); saveRecord.reset(); }}
              maxLength={200}
              aria-required="true"
              error={name.trim() ? undefined : `กรุณาตั้งชื่อ${kind}`}
            />
            {withProvince ? (
              <FormInput
                label="จังหวัด (ไม่ใส่ก็ได้)"
                value={province}
                onChange={(event) => { setTypedProvince(event.target.value); saveRecord.reset(); }}
                maxLength={120}
              />
            ) : null}
            <div className="flex flex-row-reverse flex-wrap items-center justify-start gap-3 pt-1">
              {/* aria-disabled, not disabled: a natively disabled button drops keyboard focus after saving. */}
              <Button type="submit" aria-disabled={!name.trim() || unchanged || busy || saveRecord.isSuccess}>
                {saveRecord.isPending ? "กำลังบันทึก…" : "บันทึก"}
              </Button>
              <p role="status" className="text-sm text-[var(--as-ink-muted)]">
                {saveRecord.isSuccess ? "บันทึกแล้ว" : saveRecord.isPaused || deleteRecord.isPaused ? "ไม่มีอินเทอร์เน็ต ต่อได้แล้วจะทำต่อให้เอง" : ""}
              </p>
            </div>
            {saveRecord.isError ? <p role="alert" className="text-sm font-semibold text-[var(--as-danger)]">บันทึกไม่สำเร็จ ลองอีกครั้ง</p> : null}
          </form>
        </div>

        <section
          aria-labelledby="record-delete-heading"
          className="flex flex-col gap-4 rounded-[20px] border border-[#ecd6c8] bg-[#fdf8f4] px-5 py-4"
        >
          <div className="min-w-0">
            <h2 id="record-delete-heading" className="text-[0.9375rem] font-bold text-[#7a3f22]">ลบ{kind}</h2>
            <p className="mt-0.5 text-[0.8125rem] leading-5 text-[#7a5a48]">
              {kind === "พื้นที่" ? "แปลงทั้งหมดในพื้นที่นี้จะหายไปด้วย " : ""}ลบแล้วกู้คืนในแอปไม่ได้
            </p>
            {deleteRecord.isError ? <p role="alert" className="mt-2 text-sm font-semibold text-[var(--as-danger)]">ลบไม่สำเร็จ ลองอีกครั้ง</p> : null}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {confirming ? (
              <>
                <Button variant="ghost" onClick={() => { setConfirming(false); deleteRecord.reset(); }} disabled={deleteRecord.isPending}>
                  ไม่ลบ
                </Button>
                <Button variant="danger" onClick={() => deleteRecord.mutate()} disabled={busy}>
                  {deleteRecord.isPending ? "กำลังลบ…" : `ยืนยันลบ${kind}`}
                </Button>
              </>
            ) : (
              <Button variant="secondary" className="!border-[#e3c3b0] !bg-white !text-[#9a4a26]" onClick={() => setConfirming(true)} disabled={busy}>
                ลบ{kind}นี้
              </Button>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    // Near the top on phones: Safari ignores taps in the strip above its keyboard, where a centred
    // box would put the save button.
    <dialog
      ref={dialogRef}
      aria-label={`แก้ไข${kind}`}
      className="m-auto max-sm:mt-3 w-[min(480px,calc(100vw-24px))] rounded-[24px] border-0 bg-[#fbfbf7] p-6 text-[var(--as-ink)] shadow-[var(--as-shadow-lg)] backdrop:bg-[rgb(9_26_19/0.5)]"
      onCancel={(event) => {
        // Escape goes through React too, so the page and the dialog never disagree.
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">แก้ไข{kind}</h2>
        <button type="button" aria-label="ปิด" disabled={busy} onClick={onClose} className="grid h-11 w-11 place-items-center rounded-full text-2xl hover:bg-[#eef1ea]">
          <span aria-hidden="true">×</span>
        </button>
      </div>
      {body}
    </dialog>
  );
}
