"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { useOrganizationPermission } from "../lib/permissions";
import { Button, buttonClassName } from "./Button";
import { Card, EmptyState, FormInput, LoadingBlock } from "./Primitives";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);
// Identity and role queries stay put after a save or delete: refetching them would blank the form.
const KEEP_ON_WRITE = new Set(["current-user", "organizations", "organization-members"]);
const refreshRecords = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.invalidateQueries({ predicate: (query) => !KEEP_ON_WRITE.has(String(query.queryKey[0])) });

export type RecordValues = { name: string; province?: string | null };

/**
 * Rename or delete one farm or field. The API decides ownership and role; this screen only hides
 * the controls from accounts that cannot manage, and shows loading, missing, error and saved states.
 */
export function RecordSettings({
  kind,
  record,
  loading,
  loadError,
  backHref,
  backLabel,
  withProvince = false,
  save,
  remove,
  afterDeleteHref
}: {
  kind: "พื้นที่" | "แปลง";
  record?: { organization_id: string; name: string; province?: string | null };
  loading: boolean;
  loadError: unknown;
  backHref: string;
  backLabel: string;
  withProvince?: boolean;
  save: (values: RecordValues) => Promise<unknown>;
  remove: () => Promise<unknown>;
  afterDeleteHref: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const permission = useOrganizationPermission(record?.organization_id);
  const [name, setName] = useState("");
  const [province, setProvince] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [filled, setFilled] = useState(false);
  // A background re-check of the role briefly reports "cannot manage"; keep the last settled answer meanwhile.
  const [canManage, setCanManage] = useState<boolean | null>(null);
  useEffect(() => {
    if (record && !permission.isLoading) setCanManage(permission.canManage);
  }, [record, permission.isLoading, permission.canManage]);

  // Fill the form once; a background refetch must not wipe what the user is typing.
  useEffect(() => {
    if (!record || filled) return;
    setName(record.name);
    setProvince(record.province ?? "");
    setFilled(true);
  }, [record, filled]);

  const saveRecord = useMutation({
    mutationFn: () => save(withProvince ? { name: name.trim(), province: province.trim() || null } : { name: name.trim() }),
    onSuccess: () => refreshRecords(queryClient)
  });
  const deleteRecord = useMutation({
    mutationFn: remove,
    onSuccess: async () => {
      router.replace(afterDeleteHref);
      await refreshRecords(queryClient);
    }
  });

  const missing = loadError instanceof ApiError && loadError.status === 404;
  const unchanged = Boolean(record) && name.trim() === record!.name && (!withProvince || (province.trim() || null) === (record!.province ?? null));
  const busy = saveRecord.isPending || deleteRecord.isPending;

  let body: React.ReactNode;
  if (deleteRecord.isSuccess) {
    // Leaving: the refetch of the deleted record must not flash "not found".
    body = <LoadingBlock label={`ลบ${kind}แล้ว กำลังกลับ…`} />;
  } else if (loading || (record && !permission.isError && canManage === null)) {
    body = <LoadingBlock label={`กำลังเปิดข้อมูล${kind}…`} />;
  } else if (loadError instanceof ApiError && AUTH_FAILURES.has(loadError.code)) {
    body = (
      <EmptyState
        title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"
        description={`ระบบซ่อนข้อมูล${kind}ไว้จนกว่าจะเข้าสู่ระบบอีกครั้ง`}
        role="alert"
        action={<Link href="/login?mode=login" className={buttonClassName()}>ไปหน้าเข้าสู่ระบบ</Link>}
      />
    );
  } else if (missing) {
    body = <EmptyState title={`ไม่พบ${kind}นี้`} description={`${kind}อาจถูกลบไปแล้ว หรือบัญชีนี้ไม่มีสิทธิ์เปิด`} role="alert" />;
  } else if (loadError || permission.isError || !record) {
    body = <EmptyState title={`ยังเปิดข้อมูล${kind}ไม่ได้`} description="ตรวจสอบการเชื่อมต่อ แล้วลองอีกครั้ง" role="alert" />;
  } else if (!canManage) {
    body = <EmptyState title="บัญชีนี้ดูได้อย่างเดียว" description={`ต้องมีสิทธิ์ผู้จัดการแปลงขึ้นไปจึงจะแก้ไขหรือลบ${kind}ได้`} />;
  } else {
    body = (
      <div className="space-y-4">
        <Card className="p-6 sm:px-7">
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
              onChange={(event) => { setName(event.target.value); saveRecord.reset(); }}
              maxLength={200}
              aria-required="true"
              error={name.trim() ? undefined : `กรุณาตั้งชื่อ${kind}`}
            />
            {withProvince ? (
              <FormInput
                label="จังหวัด"
                value={province}
                onChange={(event) => { setProvince(event.target.value); saveRecord.reset(); }}
                maxLength={120}
              />
            ) : null}
            <div className="flex flex-row-reverse flex-wrap items-center justify-start gap-3 pt-1">
              {/* aria-disabled, not disabled: a natively disabled button drops keyboard focus after saving. */}
              <Button type="submit" aria-disabled={!name.trim() || unchanged || busy || saveRecord.isSuccess}>
                {saveRecord.isPending ? "กำลังบันทึก…" : "บันทึก"}
              </Button>
              <p role="status" className="text-sm text-[var(--as-ink-muted)]">
                {saveRecord.isSuccess ? "บันทึกแล้ว" : ""}
              </p>
            </div>
            {saveRecord.isError ? <p role="alert" className="text-sm font-semibold text-[var(--as-danger)]">บันทึกไม่สำเร็จ ลองอีกครั้ง</p> : null}
          </form>
        </Card>

        <section
          aria-labelledby="record-delete-heading"
          className="flex flex-col gap-4 rounded-[20px] border border-[#ecd6c8] bg-[#fdf8f4] px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7"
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
    <div className="mx-auto w-full max-w-[640px] space-y-5 px-5 py-8">
      <div className="min-w-0">
        <Link href={backHref} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--as-primary)] hover:underline">
          <span aria-hidden="true">←</span>{backLabel}
        </Link>
        <h1 className="mt-1 text-[2rem] font-bold leading-tight text-[var(--as-ink)]">แก้ไข{kind}</h1>
        {record ? <p className="mt-1.5 break-words text-sm text-[var(--as-ink-muted)]">{record.name}</p> : null}
      </div>
      {body}
    </div>
  );
}
