"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { apiFetch } from "../lib/api";
import { isTerminalAuthError, usePurgeOnTerminalAuth } from "../lib/tenantQueries";
import type { FieldBoundary, User } from "../lib/types";
import { buttonClassName } from "./Button";
import { MapWorkspaceShell } from "./MapWorkspaceShell";
import { EmptyState, LoadingBlock } from "./Primitives";

/** Old field links open the main page with that field chosen. Only the API knows which area holds it. */
export function FieldRedirect({ edit = false }: { edit?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const identity = useQuery({ queryKey: ["current-user"], queryFn: ({ signal }) => apiFetch<User>("/api/v1/auth/me", { signal }), retry: false });
  const field = useQuery({
    queryKey: ["field", identity.data?.id, id],
    queryFn: ({ signal }) => apiFetch<FieldBoundary>(`/api/v1/fields/${id}`, { signal }),
    enabled: identity.isSuccess && !identity.isFetching,
    retry: false
  });
  const terminal = [identity.error, field.error].some(isTerminalAuthError);
  usePurgeOnTerminalAuth(terminal);
  const target = field.data?.id === id ? `/farms/${field.data.farm_id}?field=${id}${edit ? "&edit=field" : ""}` : null;
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);
  const failed = identity.isError || field.isError || (field.isSuccess && !target);
  return (
    <MapWorkspaceShell accountLabel={null}>
      <div className="mx-auto w-full max-w-[560px] px-5 py-8">
        {terminal ? (
          <EmptyState
            title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"
            description="ระบบซ่อนข้อมูลแปลงไว้จนกว่าจะเข้าสู่ระบบอีกครั้ง"
            role="alert"
            action={<Link href="/login?mode=login" className={buttonClassName()}>ไปหน้าเข้าสู่ระบบ</Link>}
          />
        ) : failed ? (
          <EmptyState
            title="เปิดแปลงนี้ไม่ได้"
            description="แปลงอาจถูกลบไปแล้ว หรือบัญชีนี้ไม่มีสิทธิ์เปิด"
            role="alert"
            action={<Link href="/farms" className={buttonClassName()}>ไปแปลงของฉัน</Link>}
          />
        ) : <LoadingBlock label="กำลังเปิดแปลง…" />}
      </div>
    </MapWorkspaceShell>
  );
}
