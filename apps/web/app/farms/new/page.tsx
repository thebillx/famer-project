"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, buttonClassName } from "../../../components/Button";
import { AppShell } from "../../../components/MapWorkspaceShell";
import { Card, EmptyState, FormInput, LoadingBlock } from "../../../components/Primitives";
import { apiFetch } from "../../../lib/api";
import { useManageableOrganizations } from "../../../lib/permissions";
import type { Farm } from "../../../lib/types";

const schema = z.object({
  organization_id: z.string().min(1),
  name: z.string().min(1, "กรุณากรอกชื่อฟาร์ม"),
  province: z.string().optional()
});

type FarmForm = z.infer<typeof schema>;

export default function NewFarmPage() {
  const router = useRouter();
  const access = useManageableOrganizations();
  const form = useForm<FarmForm>({
    resolver: zodResolver(schema),
    defaultValues: {
      organization_id: "",
      name: "",
      province: ""
    }
  });

  useEffect(() => {
    const current = form.getValues("organization_id");
    const firstOrganization = access.manageableOrganizations[0]?.id;
    if (!current && firstOrganization) {
      form.setValue("organization_id", firstOrganization);
    }
  }, [access.manageableOrganizations, form]);

  const createFarm = useMutation({
    mutationFn: (values: FarmForm) =>
      apiFetch<Farm>("/api/v1/farms", {
        method: "POST",
        body: JSON.stringify({ ...values, province: values.province || null })
      }),
    onSuccess: (farm) => router.push(`/farms/${farm.id}/fields/new?onboarding=1`)
  });

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[560px] px-5 py-8">
        <nav aria-label="ขั้นตอนการเพิ่มพื้นที่" className="flex items-center gap-2.5 text-[0.8125rem] font-semibold text-[var(--as-ink-muted)]">
          <span className="rounded-full bg-[var(--as-primary)] px-3 py-1 text-white" aria-current="step">1 ข้อมูลฟาร์ม</span>
          <span aria-hidden="true">→</span>
          <span className="rounded-full bg-[#eef1ea] px-3 py-1">2 ขอบเขตแปลง</span>
        </nav>

        <h1 className="mt-4 text-[2rem] font-bold leading-tight text-[var(--as-ink)]">สร้างฟาร์ม</h1>
        <p className="mt-1.5 text-sm text-[var(--as-ink-muted)]">
          ตั้งชื่อพื้นที่ทำงาน แล้วไปวาดขอบเขตแปลงแรกต่อทันที
        </p>

        <Card className="mt-5 p-6 sm:p-7">
          {access.isLoading ? <LoadingBlock label="กำลังตรวจสอบสิทธิ์ขององค์กร…" /> : null}
          {access.isError ? (
            <p role="alert" className="rounded-[var(--as-radius-md)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] p-3 text-sm font-semibold text-[var(--as-danger)]">
              {access.error instanceof Error ? access.error.message : "ไม่สามารถตรวจสอบสิทธิ์ขององค์กรได้"}
            </p>
          ) : null}

          {!access.isLoading && !access.isError && access.manageableOrganizations.length === 0 ? (
            <EmptyState
              title="บัญชีนี้มีสิทธิ์ดูข้อมูลเท่านั้น"
              description="ต้องมีสิทธิ์ผู้จัดการแปลงขึ้นไปจึงจะสร้างฟาร์มใหม่ได้"
            />
          ) : null}

          {access.manageableOrganizations.length > 0 ? (
            <form
              className="space-y-5"
              onSubmit={form.handleSubmit((values) => createFarm.mutate(values))}
            >
              <label className="block">
                <span className="as-label">องค์กร</span>
                <select {...form.register("organization_id")} className="as-input">
                  {access.manageableOrganizations.map((organization) => (
                    <option key={organization.id} value={organization.id}>
                      {organization.name}
                    </option>
                  ))}
                </select>
              </label>

              <FormInput
                label="ชื่อฟาร์ม"
                placeholder="เช่น สวนเชียงใหม่"
                error={form.formState.errors.name?.message}
                {...form.register("name")}
              />
              <FormInput
                label="จังหวัด"
                placeholder="เช่น เชียงใหม่"
                hint="ช่วยให้จำได้ว่าฟาร์มนี้อยู่ที่ไหน"
                {...form.register("province")}
              />

              {createFarm.isError ? (
                <p role="alert" className="rounded-[var(--as-radius-md)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] p-3 text-sm font-semibold text-[var(--as-danger)]">
                  สร้างฟาร์มไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button type="submit" size="lg" isLoading={createFarm.isPending} loadingLabel="กำลังสร้างฟาร์ม…">
                  บันทึกและวาดแปลง <span aria-hidden="true">→</span>
                </Button>
                <Link href="/farms" className={buttonClassName({ variant: "ghost", size: "lg" })}>
                  ยกเลิก
                </Link>
              </div>
            </form>
          ) : null}
        </Card>

        <p className="mt-4 rounded-[14px] bg-[#eef1ea] px-4 py-3.5 text-[0.8125rem] leading-6 text-[#3e5046]">
          <strong className="mr-2 text-[var(--as-ink)]">ขั้นต่อไป</strong>
          แตะมุมแปลงบนแผนที่ หรือกรอกพิกัด WGS84 ก็ได้
        </p>
      </div>
    </AppShell>
  );
}
