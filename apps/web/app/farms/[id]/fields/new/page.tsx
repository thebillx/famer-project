"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, buttonClassName } from "../../../../../components/Button";
import { FieldMap } from "../../../../../components/FieldMap";
import { AppShell } from "../../../../../components/MapWorkspaceShell";
import { EmptyState, FormInput, LoadingBlock } from "../../../../../components/Primitives";
import { apiFetch } from "../../../../../lib/api";
import { useOrganizationPermission } from "../../../../../lib/permissions";
import type { Farm, FieldBoundary, GeoJsonPolygon } from "../../../../../lib/types";

type MapStatus = "loading" | "ready" | "error";

export default function NewFieldPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [name, setName] = useState("แปลง 1");
  const [geometry, setGeometry] = useState<GeoJsonPolygon | null>(null);
  const [pointCount, setPointCount] = useState(0);
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");

  const farm = useQuery({
    queryKey: ["farm", params.id],
    queryFn: () => apiFetch<Farm>(`/api/v1/farms/${params.id}`)
  });
  const permission = useOrganizationPermission(farm.data?.organization_id);
  const saveField = useMutation({
    mutationFn: () =>
      apiFetch<FieldBoundary>(`/api/v1/farms/${params.id}/fields`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), geometry })
      }),
    onSuccess: () => router.push(`/farms/${params.id}`)
  });

  const saveState = useMemo(() => {
    if (!name.trim()) return "กรุณาตั้งชื่อแปลง";
    if (pointCount < 3) return `เพิ่มอีก ${3 - pointCount} จุดเพื่อสร้างขอบเขต`;
    if (!geometry) return "แก้ไขเส้นขอบเขตที่ตัดกันก่อนบันทึก";
    if (mapStatus === "loading") return "กำลังเตรียมแผนที่เพื่อแสดงขอบเขตก่อนบันทึก";
    if (mapStatus === "error") return "ขอบเขตพร้อมบันทึกจากตัวอย่างพิกัด พื้นที่จะคำนวณโดยเซิร์ฟเวอร์";
    return "ขอบเขตพร้อมบันทึก พื้นที่จะคำนวณโดยเซิร์ฟเวอร์";
  }, [geometry, mapStatus, name, pointCount]);

  const canSave = Boolean(
    geometry &&
      name.trim() &&
      (mapStatus === "ready" || mapStatus === "error")
  );

  const steps = (
    <nav aria-label="ขั้นตอนการเพิ่มพื้นที่" className="flex items-center gap-2.5 text-[0.8125rem] font-semibold text-[var(--as-ink-muted)]">
      <span className="rounded-full bg-[#eef1ea] px-3 py-1">1 ชื่อพื้นที่</span>
      <span aria-hidden="true">→</span>
      <span className="rounded-full bg-[var(--as-primary)] px-3 py-1 text-white" aria-current="step">2 ขอบเขตแปลง</span>
    </nav>
  );

  if (!permission.canManage) {
    return (
      <AppShell>
        <div className="mx-auto w-full max-w-[640px] space-y-5 px-5 py-8">
          <Link href={`/farms/${params.id}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--as-primary)]">
            <span aria-hidden="true">←</span>กลับไปที่แผนที่แปลง
          </Link>
          {steps}
          <h1 className="text-[2rem] font-bold leading-tight text-[var(--as-ink)]">เพิ่มแปลง</h1>
          {farm.isLoading || permission.isLoading ? <LoadingBlock label="กำลังตรวจสอบสิทธิ์การเพิ่มแปลง…" /> : null}
          {farm.isError || permission.isError ? (
            <EmptyState
              title="ยังเปิดหน้าสร้างแปลงไม่ได้"
              description="ตรวจสอบการเชื่อมต่อและสิทธิ์ของบัญชี แล้วลองอีกครั้ง"
              role="alert"
            />
          ) : null}
          {!farm.isLoading && !farm.isError && !permission.isLoading && !permission.isError ? (
            <EmptyState
              title="บัญชีนี้มีสิทธิ์ดูข้อมูลเท่านั้น"
              description="ต้องมีสิทธิ์ผู้จัดการแปลงขึ้นไปจึงจะเพิ่มขอบเขตแปลงได้"
            />
          ) : null}
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <FieldMap
        editable
        onGeometryChange={setGeometry}
        onPointCountChange={setPointCount}
        onMapStatusChange={setMapStatus}
        panel={{
          top: (
            <>
              {steps}
              <div>
                <h1 className="text-[1.45rem] font-bold leading-snug text-[var(--as-ink)]">เพิ่มแปลง</h1>
                {farm.data ? (
                  <p className="mt-1 break-words text-[0.8125rem] text-[var(--as-ink-muted)]">อยู่ใน {farm.data.name}</p>
                ) : null}
              </div>
              <FormInput
                label="ชื่อแปลง"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="เช่น แปลงเหนือ"
                hint="ใช้ชื่อที่จำได้ง่ายเวลาอยู่ในพื้นที่จริง"
                aria-required="true"
              />
            </>
          ),
          bottom: (
            <div className="sticky bottom-0 z-10 space-y-3 border-t border-[rgb(25_45_36/0.08)] bg-[#fbfbf7] px-[22px] pb-4 pt-3.5">
              <div className="rounded-[14px] bg-[#f1f5ed] px-4 py-3" role="status" aria-live="polite">
                <p className="text-[0.9375rem] font-bold text-[var(--as-ink)]">
                  {canSave ? "พร้อมบันทึกแปลง" : "ยังบันทึกไม่ได้"}
                </p>
                <p className="mt-0.5 text-[0.8125rem] leading-5 text-[var(--as-ink-muted)]">
                  {pointCount} จุด · {saveState}
                </p>
              </div>
              {saveField.isError ? (
                <p role="alert" className="rounded-[var(--as-radius-md)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] p-3 text-sm font-semibold text-[var(--as-danger)]">
                  บันทึกแปลงไม่สำเร็จ กรุณาตรวจสอบขอบเขตและลองอีกครั้ง
                </p>
              ) : null}
              <div className="flex gap-2.5">
                <Link href={`/farms/${params.id}`} className={buttonClassName({ variant: "ghost", size: "lg", className: "flex-1" })}>
                  ยกเลิก
                </Link>
                <Button
                  type="button"
                  size="lg"
                  className="flex-1"
                  isLoading={saveField.isPending}
                  loadingLabel="กำลังบันทึก…"
                  disabled={!canSave}
                  onClick={() => {
                    if (canSave) saveField.mutate();
                  }}
                >
                  บันทึกแปลง
                </Button>
              </div>
            </div>
          )
        }}
      />
    </AppShell>
  );
}
