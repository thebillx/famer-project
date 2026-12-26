"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect } from "react";
import type React from "react";
import { buttonClassName } from "../../components/Button";
import { FarmCollection } from "../../components/farms/FarmCollection";
import { AppShell } from "../../components/MapWorkspaceShell";
import { LoadingBlock } from "../../components/Primitives";
import { ApiError, apiFetch } from "../../lib/api";
import { useFarmListPermissions } from "../../lib/permissions";
import type { Farm, User } from "../../lib/types";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);
const TENANT_QUERY_ROOTS = new Set([
  "current-user",
  "farms",
  "farm",
  "fields",
  "organizations",
  "organization-members",
  "satellite-latest",
  "observations",
  "farm-inspection-overview"
]);

function isTerminalAuthError(error: unknown): error is ApiError {
  return error instanceof ApiError && AUTH_FAILURES.has(error.code);
}

function farmErrorCopy(error: unknown): { title: string; description: string } {
  if (!(error instanceof ApiError)) {
    return {
      title: "โหลดรายการฟาร์มไม่สำเร็จ",
      description: "ไม่สามารถเชื่อมต่อบริการได้ กรุณาลองใหม่อีกครั้ง"
    };
  }
  if (error.status === 403) {
    return {
      title: "บัญชีนี้ไม่มีสิทธิ์เปิดรายการฟาร์ม",
      description: "ระบบไม่แสดงรายละเอียดของพื้นที่ทำงานที่บัญชีนี้เข้าถึงไม่ได้"
    };
  }
  if (error.status === 404 || error.status === 422) {
    return {
      title: "ไม่พบรายการที่มองเห็นได้",
      description: "ตัวเลือกพื้นที่ทำงานไม่ถูกต้องหรือไม่พร้อมให้บัญชีนี้ใช้งาน"
    };
  }
  if (error.status === 429) {
    return {
      title: "มีคำขอมากเกินไป กรุณาลองใหม่ภายหลัง",
      description: "ระบบหยุดการลองซ้ำอัตโนมัติแล้ว คุณสามารถลองใหม่เมื่อพร้อม"
    };
  }
  return {
    title: "โหลดรายการฟาร์มไม่สำเร็จ",
    description: "บริการรายการฟาร์มยังไม่พร้อมใช้งาน กรุณาลองใหม่อีกครั้ง"
  };
}

function StatePanel({
  title,
  description,
  role,
  action
}: {
  title: string;
  description: string;
  role?: "alert" | "status";
  action?: React.ReactNode;
}) {
  return (
    <section
      className="rounded-[var(--as-radius-lg)] border border-[var(--as-border)] bg-[var(--as-surface)] p-6 shadow-[var(--as-shadow-sm)]"
      role={role}
    >
      <h2 className="text-lg font-bold text-[var(--as-ink)]">{title}</h2>
      <p className="mt-2 max-w-2xl text-[var(--as-ink-muted)]">{description}</p>
      {action ? <div className="mt-5 flex flex-wrap gap-3">{action}</div> : null}
    </section>
  );
}

/** A field belongs to a farm: one farm goes straight to drawing, several ask which farm first. */
function AddFieldAction({ farms }: { farms: Farm[] }) {
  const label = <><span aria-hidden="true">+</span> เพิ่มแปลง</>;
  if (farms.length === 1) {
    return <Link href={`/farms/${farms[0].id}/fields/new`} className={buttonClassName({ size: "lg" })}>{label}</Link>;
  }
  return (
    <details className="relative">
      <summary className={buttonClassName({ size: "lg", className: "cursor-pointer list-none" })}>{label}</summary>
      <div className="absolute left-0 z-10 mt-2 max-h-80 w-72 max-w-[calc(100vw-2.5rem)] overflow-auto rounded-2xl bg-white p-2 shadow-[var(--as-shadow-lg)] ring-1 ring-[var(--as-border)] sm:left-auto sm:right-0">
        <p className="px-3 py-2 text-sm text-[var(--as-ink-muted)]">เพิ่มแปลงในฟาร์มไหน</p>
        <ul aria-label="เลือกฟาร์มที่จะเพิ่มแปลง">
          {farms.map((farm) => (
            <li key={farm.id}>
              <Link href={`/farms/${farm.id}/fields/new`} className="flex min-h-11 items-center break-words rounded-xl px-3 py-2 font-semibold text-[var(--as-ink)] hover:bg-[var(--as-surface-soft)]">
                {farm.name}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

export default function FarmsPage() {
  const queryClient = useQueryClient();
  const identity = useQuery({
    queryKey: ["current-user"],
    queryFn: ({ signal }) => apiFetch<User>("/api/v1/auth/me", { signal }),
    retry: false
  });
  const farms = useQuery({
    queryKey: ["farms", identity.data?.id],
    queryFn: ({ signal }) => apiFetch<Farm[]>("/api/v1/farms", { signal }),
    enabled: Boolean(identity.data),
    retry: false
  });
  const permissions = useFarmListPermissions(identity.data);

  const terminalAuth = [identity.error, farms.error, ...permissions.errors].some(isTerminalAuthError);
  const identitySettled = identity.isSuccess && !identity.isFetching;
  const canCreateFarm = identitySettled && permissions.manageableOrganizations.length > 0;
  const farmData = identitySettled ? farms.data : undefined;
  const hasFarms = Boolean(farmData?.length);
  const manageableFarms = (farmData ?? []).filter((farm) =>
    permissions.manageableOrganizations.some((organization) => organization.id === farm.organization_id));
  const hasResolvedFarmData = farmData !== undefined;

  useEffect(() => {
    if (!terminalAuth) return;
    void queryClient.cancelQueries({
      predicate: (query) => TENANT_QUERY_ROOTS.has(String(query.queryKey[0]))
    });
    queryClient.removeQueries({
      predicate: (query) => TENANT_QUERY_ROOTS.has(String(query.queryKey[0]))
    });
  }, [queryClient, terminalAuth]);

  const retryIdentity = () => void identity.refetch();
  const retryFarms = () => void farms.refetch();
  const retryPermissions = () => void permissions.retry();

  return (
    <AppShell>
      <div className="mx-auto max-w-[1080px] space-y-6 px-5 py-8 sm:px-7">
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[2rem] font-bold leading-tight text-[var(--as-ink)]">แปลงของคุณ</h1>
            <p className="mt-1.5 text-sm text-[var(--as-ink-muted)]" aria-live="polite">
              {farmData && farmData.length > 0 ? (
                <>
                  <span className="font-semibold text-[var(--as-ink)]">{farmData.length} ฟาร์ม</span>
                  {" · "}
                </>
              ) : null}
              เลือกฟาร์มเพื่อดูแปลงและภาพดาวเทียมล่าสุด
            </p>
          </div>
          {!terminalAuth && manageableFarms.length > 0 ? (
            <AddFieldAction farms={manageableFarms} />
          ) : null}
        </section>

        {identity.isPending || identity.isFetching ? (
          <LoadingBlock label="กำลังตรวจสอบบัญชี…" />
        ) : null}

        {terminalAuth ? (
          <StatePanel
            role="alert"
            title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"
            description="ข้อมูลพื้นที่ทำงานถูกซ่อนแล้วเพื่อป้องกันการแสดงข้อมูลจากบัญชีก่อนหน้า"
            action={<Link href="/login?mode=login" className={buttonClassName()}>ไปหน้าเข้าสู่ระบบ</Link>}
          />
        ) : null}

        {!terminalAuth && identity.isError ? (
          <StatePanel
            role="alert"
            title="ตรวจสอบบัญชีไม่สำเร็จ"
            description={identity.error instanceof Error ? identity.error.message : "กรุณาลองใหม่อีกครั้ง"}
            action={<button type="button" className={buttonClassName()} onClick={retryIdentity}>ลองใหม่</button>}
          />
        ) : null}

        {!terminalAuth && identitySettled && farms.isPending ? (
          <LoadingBlock label="กำลังโหลดรายการฟาร์ม…" />
        ) : null}

        {!terminalAuth && identitySettled && farms.isError && !hasFarms ? (
          <StatePanel
            role="alert"
            {...(hasResolvedFarmData
              ? {
                  title: "ยังยืนยันไม่ได้ว่ารายการฟาร์มว่างอยู่",
                  description: "การอัปเดตครั้งล่าสุดไม่สำเร็จ ระบบจึงไม่แสดงสถานะไม่มีฟาร์มจนกว่าจะตรวจสอบใหม่"
                }
              : farmErrorCopy(farms.error))}
            action={<button type="button" className={buttonClassName()} onClick={retryFarms}>ลองโหลดอีกครั้ง</button>}
          />
        ) : null}

        {!terminalAuth && hasFarms ? (
          <>
            {farms.isFetching ? (
              <p role="status" className="font-semibold text-[var(--as-ink-muted)]">
                กำลังอัปเดตรายการ…
              </p>
            ) : null}
            {farms.isError ? (
              <StatePanel
                role="alert"
                title="รายการที่แสดงอาจไม่ใช่ข้อมูลล่าสุด"
                description="การอัปเดตครั้งล่าสุดไม่สำเร็จ คุณยังเปิดข้อมูลที่ตรวจสอบแล้วของบัญชีเดิมได้"
                action={<button type="button" className={buttonClassName({ variant: "secondary" })} onClick={retryFarms}>ลองอัปเดตอีกครั้ง</button>}
              />
            ) : null}
            {permissions.isPending || permissions.isFetching ? (
              <p role="status" className="rounded-[var(--as-radius-md)] border border-[var(--as-border)] bg-[var(--as-surface-soft)] p-4 text-[var(--as-ink-muted)]">
                กำลังตรวจสอบสิทธิ์การสร้างฟาร์ม…
              </p>
            ) : null}
            {permissions.isError ? (
              <StatePanel
                role="alert"
                title="ยังตรวจสอบสิทธิ์การสร้างฟาร์มไม่ได้"
                description="ปุ่มสร้างฟาร์มจึงถูกปิดไว้เพื่อความปลอดภัย"
                action={<button type="button" className={buttonClassName({ variant: "secondary" })} onClick={retryPermissions}>ลองตรวจสอบสิทธิ์อีกครั้ง</button>}
              />
            ) : null}
            {!permissions.isPending && !permissions.isFetching && !permissions.isError && !canCreateFarm ? (
              <StatePanel
                title="สิทธิ์สำหรับการดูข้อมูล"
                description="คุณเปิดดูฟาร์มและแปลงได้ แต่การสร้างฟาร์มต้องใช้สิทธิ์ผู้จัดการแปลงขึ้นไป"
              />
            ) : null}
            <FarmCollection farms={farmData ?? []} organizationNames={permissions.organizationNames} userId={identity.data?.id} manageableOrganizationIds={permissions.manageableOrganizations.map((organization) => organization.id)} createHref={canCreateFarm ? "/farms/new" : undefined} />
          </>
        ) : null}

        {!terminalAuth && identitySettled && !farms.isError && farmData?.length === 0 && (permissions.isPending || permissions.isFetching) ? (
          <StatePanel
            role="status"
            title="กำลังตรวจสอบสิทธิ์การสร้างฟาร์ม…"
            description="ระบบจะแสดงทางเลือกที่เหมาะกับบทบาทของบัญชีหลังตรวจสอบสิทธิ์เสร็จ"
          />
        ) : null}

        {!terminalAuth && identitySettled && !farms.isError && farmData?.length === 0 && !permissions.isPending && !permissions.isFetching ? (
          permissions.isError ? (
            <StatePanel
              role="alert"
              title="ยังตรวจสอบสิทธิ์การสร้างฟาร์มไม่ได้"
              description="ปุ่มสร้างฟาร์มจึงถูกปิดไว้เพื่อความปลอดภัย"
              action={<button type="button" className={buttonClassName({ variant: "secondary" })} onClick={retryPermissions}>ลองตรวจสอบสิทธิ์อีกครั้ง</button>}
            />
          ) : permissions.organizations.length === 0 ? (
            <StatePanel
              title="บัญชีนี้ยังไม่มีพื้นที่ทำงานขององค์กร"
              description="เมื่อบัญชีได้รับสมาชิกภาพที่ใช้งานอยู่ รายการฟาร์มที่เข้าถึงได้จะแสดงที่นี่"
            />
          ) : canCreateFarm ? (
            <StatePanel
              title="ยังไม่มีฟาร์ม"
              description="ตั้งชื่อฟาร์มแรก แล้วระบบจะพาไปเพิ่มขอบเขตแปลงในขั้นตอนถัดไป"
              action={<Link href="/farms/new" className={buttonClassName()}>สร้างฟาร์มแรก</Link>}
            />
          ) : (
            <StatePanel
              title="ยังไม่มีฟาร์มที่เข้าถึงได้"
              description="บัญชีนี้ยังไม่มีรายการฟาร์มที่เปิดดูได้ในพื้นที่ทำงานปัจจุบัน"
            />
          )
        ) : null}
      </div>
    </AppShell>
  );
}
