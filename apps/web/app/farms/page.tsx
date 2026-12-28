"use client";

import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type React from "react";
import { buttonClassName } from "../../components/Button";
import { AppShell } from "../../components/MapWorkspaceShell";
import { LoadingBlock } from "../../components/Primitives";
import { ApiError, apiFetch } from "../../lib/api";
import { firstArea, useAreaStatuses } from "../../lib/areaSummary";
import { useFarmListPermissions } from "../../lib/permissions";
import { isTerminalAuthError, usePurgeOnTerminalAuth } from "../../lib/tenantQueries";
import type { Farm, User } from "../../lib/types";

// Its map code is only needed here when there is nothing to open.
const FirstField = dynamic(() => import("../../components/FirstField"), {
  loading: () => <AppShell><LoadingBlock label="กำลังเปิดหน้าวาดแปลง…" /></AppShell>
});

const NO_FARMS: Farm[] = [];

function farmErrorCopy(error: unknown): { title: string; description: string } {
  if (!(error instanceof ApiError)) {
    return {
      title: "โหลดรายการแปลงไม่สำเร็จ",
      description: "ไม่สามารถเชื่อมต่อบริการได้ กรุณาลองใหม่อีกครั้ง"
    };
  }
  if (error.status === 403) {
    return {
      title: "บัญชีนี้ไม่มีสิทธิ์เปิดรายการแปลง",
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
    title: "โหลดรายการแปลงไม่สำเร็จ",
    description: "บริการรายการแปลงยังไม่พร้อมใช้งาน กรุณาลองใหม่อีกครั้ง"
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

/**
 * The way in: it opens the area with fields to visit first, and stays only when there is nothing to
 * open yet (no fields, an error, or an ended session).
 */
export default function FarmsPage() {
  const router = useRouter();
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
  const areas = useAreaStatuses(identity.data?.id, farms.data ?? NO_FARMS);

  const terminalAuth = [identity.error, farms.error, ...permissions.errors, ...areas.map((area) => area.error)].some(isTerminalAuthError);
  const identitySettled = identity.isSuccess && !identity.isFetching;
  const canCreateFarm = identitySettled && permissions.manageableOrganizations.length > 0;
  const farmData = identitySettled ? farms.data : undefined;
  const hasFarms = Boolean(farmData?.length);
  const hasResolvedFarmData = farmData !== undefined;

  usePurgeOnTerminalAuth(terminalAuth);

  // One area needs no choosing; with several, wait until each one's saved answer is known.
  // A list still being refreshed may name an area that is gone.
  const target = !terminalAuth && identitySettled && !farms.isFetching && areas.length && (areas.length === 1 || areas.every((area) => area.settled))
    ? firstArea(areas)?.id
    : undefined;
  useEffect(() => {
    if (target) router.replace(`/farms/${target}`);
  }, [router, target]);

  const retryIdentity = () => void identity.refetch();
  const retryFarms = () => void farms.refetch();
  const retryPermissions = () => void permissions.retry();

  const nothingYet = !terminalAuth && identitySettled && !farms.isError && farmData?.length === 0;
  const checking = identity.isFetching || farms.isFetching || permissions.isPending || permissions.isFetching;
  const canDrawFirst = nothingYet && !checking && !permissions.isError && canCreateFarm;
  // Coming back to the tab checks everything again: keep the page, and its map, until that says otherwise.
  // A ref, not state: an extra render after the session ends would ask again and lose that message.
  const drawFirstFor = useRef<string | null>(null);
  const userId = identity.data?.id ?? null;
  useEffect(() => {
    if (!checking) drawFirstFor.current = canDrawFirst ? userId : null;
  }, [checking, canDrawFirst, userId]);
  const recheckingFirst = checking && !terminalAuth && userId !== null && drawFirstFor.current === userId;
  if (canDrawFirst || recheckingFirst) return <FirstField />;

  return (
    <AppShell>
      <div className="mx-auto max-w-[1080px] space-y-6 px-5 py-8 sm:px-7">
        <h1 className="text-[2rem] font-bold leading-tight text-[var(--as-ink)]">แปลงของคุณ</h1>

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
          <LoadingBlock label="กำลังโหลดรายการแปลง…" />
        ) : null}

        {!terminalAuth && identitySettled && farms.isError && !hasFarms ? (
          <StatePanel
            role="alert"
            {...(hasResolvedFarmData
              ? {
                  title: "ยังยืนยันไม่ได้ว่ารายการแปลงว่างอยู่",
                  description: "การอัปเดตครั้งล่าสุดไม่สำเร็จ ระบบจึงยังไม่บอกว่าไม่มีแปลงจนกว่าจะตรวจสอบใหม่"
                }
              : farmErrorCopy(farms.error))}
            action={<button type="button" className={buttonClassName()} onClick={retryFarms}>ลองโหลดอีกครั้ง</button>}
          />
        ) : null}

        {!terminalAuth && identitySettled && hasFarms ? <LoadingBlock label="กำลังเปิดแปลงของคุณ…" /> : null}

        {nothingYet && (permissions.isPending || permissions.isFetching) ? (
          <StatePanel
            role="status"
            title="กำลังตรวจสอบสิทธิ์การสร้างแปลง…"
            description="ระบบจะแสดงทางเลือกที่เหมาะกับบทบาทของบัญชีหลังตรวจสอบสิทธิ์เสร็จ"
          />
        ) : null}

        {nothingYet && !permissions.isPending && !permissions.isFetching ? (
          permissions.isError ? (
            <StatePanel
              role="alert"
              title="ยังตรวจสอบสิทธิ์การสร้างแปลงไม่ได้"
              description="ปุ่มสร้างแปลงจึงถูกปิดไว้เพื่อความปลอดภัย"
              action={<button type="button" className={buttonClassName({ variant: "secondary" })} onClick={retryPermissions}>ลองตรวจสอบสิทธิ์อีกครั้ง</button>}
            />
          ) : permissions.organizations.length === 0 ? (
            <StatePanel
              title="บัญชีนี้ยังไม่มีพื้นที่ทำงานขององค์กร"
              description="เมื่อบัญชีได้รับสมาชิกภาพที่ใช้งานอยู่ รายการแปลงที่เข้าถึงได้จะแสดงที่นี่"
            />
          ) : (
            <StatePanel
              title="ยังไม่มีแปลงที่เข้าถึงได้"
              description="บัญชีนี้ยังไม่มีรายการแปลงที่เปิดดูได้ในพื้นที่ทำงานปัจจุบัน"
            />
          )
        ) : null}
      </div>
    </AppShell>
  );
}
