"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, buttonClassName } from "../../../components/Button";
import { FieldMap, MapStillPicture } from "../../../components/FieldMap";
import draw from "../../../components/field-draw.module.css";
import { MapWorkspaceShell, mapWorkspaceStyles } from "../../../components/MapWorkspaceShell";
import { NoticePage, SignInNotice } from "../../../components/NoticePage";
import { FormInput, LoadingBlock } from "../../../components/Primitives";
import { apiFetch } from "../../../lib/api";
import { LARGE_FIELD_RAI, approximateRai, fieldTooLarge, nextFieldName } from "../../../lib/fieldSize";
import { FIRST_FIELD_VIEW, type MapView } from "../../../lib/map-style";
import { dropMapStill, readMapStill } from "../../../lib/map-still";
import { useFarmListPermissions } from "../../../lib/permissions";
import { isTerminalAuthError, usePurgeOnTerminalAuth } from "../../../lib/tenantQueries";
import { markNewField } from "../../../lib/newField";
import type { Farm, FieldBoundary, GeoJsonPolygon, User } from "../../../lib/types";

const NEW_AREA = "new";

export default function NewFieldPage() {
  return (
    <Suspense fallback={null}>
      <NewField />
    </Suspense>
  );
}

/** One page to add a field: draw it, name it, and say which area it is in. */
function NewField() {
  const search = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const wantedArea = search.get("farm");
  // Only for arriving from the first-field page; a later visit starts without it.
  const [still] = useState(readMapStill);
  useEffect(dropMapStill, []);
  // Null until typed in: the suggestion follows the area's own fields.
  const [typedName, setTypedName] = useState<string | null>(null);
  const [geometry, setGeometry] = useState<GeoJsonPolygon | null>(null);
  const [byCoordinates, setByCoordinates] = useState(false);
  const [pointCount, setPointCount] = useState(0);
  const [mapStatus, setMapStatus] = useState<"loading" | "ready" | "error">("loading");
  const [pickedArea, setPickedArea] = useState<string | null>(null);
  const [areaName, setAreaName] = useState("");
  const [province, setProvince] = useState("");
  const [pickedOrganization, setPickedOrganization] = useState<string | null>(null);

  const identity = useQuery({
    queryKey: ["current-user"],
    queryFn: ({ signal }) => apiFetch<User>("/api/v1/auth/me", { signal }),
    retry: false
  });
  const farms = useQuery({
    queryKey: ["farms", identity.data?.id],
    queryFn: ({ signal }) => apiFetch<Farm[]>("/api/v1/farms", { signal }),
    enabled: identity.isSuccess,
    retry: false
  });
  const permissions = useFarmListPermissions(identity.data);

  const organizations = permissions.manageableOrganizations;
  const areas = (farms.data ?? []).filter((farm) => organizations.some((item) => item.id === farm.organization_id));
  const area = pickedArea ?? (areas.some((farm) => farm.id === wantedArea) ? wantedArea! : areas[0]?.id ?? NEW_AREA);
  const isNewArea = area === NEW_AREA;
  const organization = pickedOrganization ?? organizations[0]?.id;
  const areaFields = useQuery({
    queryKey: ["fields", identity.data?.id, area],
    queryFn: ({ signal }) => apiFetch<FieldBoundary[]>(`/api/v1/farms/${area}/fields`, { signal }),
    enabled: farms.isSuccess && !isNewArea,
    retry: false
  });
  const name = typedName ?? nextFieldName(isNewArea ? [] : areaFields.data ?? []);

  const save = useMutation({
    mutationFn: async () => {
      // The list read again after saving must not rename what is on the page.
      setTypedName(name);
      let farmId = area;
      if (isNewArea) {
        const farm = await apiFetch<Farm>("/api/v1/farms", {
          method: "POST",
          body: JSON.stringify({ organization_id: organization, name: areaName.trim(), province: province.trim() || null })
        });
        farmId = farm.id;
        // Kept even if the field fails next: pressing save again must not make a second area.
        queryClient.setQueryData<Farm[]>(["farms", identity.data?.id], (items) => [...(items ?? []), farm]);
        setPickedArea(farm.id);
      }
      return apiFetch<FieldBoundary>(`/api/v1/farms/${farmId}/fields`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), geometry })
      });
    },
    onSuccess: async (field) => {
      markNewField(field.id);
      // The main page must not open on a list from before this field existed.
      await Promise.all(["farms", "fields", "farm-inspection-overview"].map((root) => queryClient.invalidateQueries({ queryKey: [root] })));
      router.push(`/farms/${field.farm_id}?field=${field.id}`);
    }
  });
  const terminalAuth = [identity.error, farms.error, ...permissions.errors, areaFields.error, save.error].some(isTerminalAuthError);
  usePurgeOnTerminalAuth(terminalAuth);

  if (terminalAuth) return <SignInNotice />;
  // The map opens beside the area's own fields, so it waits for them once; picking another area later does not.
  const findingPlace = pickedArea === null && areaFields.isLoading;
  if (!organizations.length || !farms.isSuccess || findingPlace) {
    const loading = findingPlace || (identity.isPending || (identity.isSuccess && (farms.isPending || permissions.isPending || permissions.isFetching)));
    // The same dark map page as before and after, so waiting does not flash a white one.
    if (loading) {
      return (
        <MapWorkspaceShell accountLabel={null} showNav={false} skipLabel="ข้ามไปยังเนื้อหา">
          <div className={`${mapWorkspaceStyles.workspace} ${draw.layout}`}>
            <div className={draw.canvas}>{still ? <MapStillPicture still={still} /> : null}</div>
            <aside className={draw.panel} aria-label="ข้อมูลแปลงใหม่">
              <div className={draw.panelScroll}>
                <h1 className="text-[1.45rem] font-bold leading-snug text-[var(--as-ink)]">เพิ่มแปลง</h1>
                <LoadingBlock label="กำลังตรวจสอบสิทธิ์การเพิ่มแปลง…" />
              </div>
            </aside>
          </div>
        </MapWorkspaceShell>
      );
    }
    if (identity.isError || farms.isError || permissions.isError) {
      return (
        <NoticePage title="ยังเปิดหน้าเพิ่มแปลงไม่ได้" description="ตรวจสอบอินเทอร์เน็ต แล้วลองอีกครั้ง" role="alert">
          <button type="button" className={buttonClassName({ size: "lg", className: "as-auth-submit" })} onClick={() => window.location.reload()}>ลองอีกครั้ง</button>
        </NoticePage>
      );
    }
    return (
      <NoticePage title="บัญชีนี้ดูได้อย่างเดียว" description="ให้เจ้าของแปลงเป็นคนเพิ่มแปลง">
        <Link href="/farms" className={buttonClassName({ size: "lg", className: "as-auth-submit" })}>ไปแปลงของฉัน</Link>
      </NoticePage>
    );
  }

  // Open where the last page was looking: the area's own fields, or the first-field backdrop.
  const nearby = areaFields.data?.[0]?.geometry.coordinates[0][0];
  const startView: MapView | undefined = nearby
    ? { center: [nearby[0], nearby[1]], zoom: 14 }
    : still || farms.data.length === 0 ? FIRST_FIELD_VIEW : undefined;

  const tooLarge = Boolean(geometry && fieldTooLarge(geometry));
  // An outline past the limit already has its own message.
  const rai = geometry && !tooLarge ? approximateRai(geometry) : null;
  const sizeText = rai === null ? "" : `ประมาณ ${rai.toLocaleString("th-TH", { maximumFractionDigits: 1 })} ไร่`;
  const missing = pointCount < 3
    ? pointCount === 0
      ? byCoordinates ? "ใส่พิกัดอย่างน้อย 3 จุด" : "แตะมุมแปลงบนแผนที่ทีละจุด"
      : `${byCoordinates ? "ใส่พิกัด" : "แตะ"}เพิ่มอีก ${3 - pointCount} จุด`
    : !geometry ? "เส้นขอบแปลงตัดกัน ลองขยับจุด"
    : tooLarge ? "แปลงใหญ่เกินไป ซูมเข้าใกล้แปลงแล้ววาดใหม่"
    : mapStatus === "loading" ? "กำลังเตรียมแผนที่…"
    : !name.trim() ? "ตั้งชื่อแปลงก่อน"
    : isNewArea && !areaName.trim() ? "ตั้งชื่อพื้นที่ก่อน"
    : null;

  return (
    <MapWorkspaceShell accountLabel={null} showNav={false} skipLabel="ข้ามไปยังเนื้อหา">
      <FieldMap
        editable
        startView={startView}
        still={startView === FIRST_FIELD_VIEW ? still : null}
        onGeometryChange={setGeometry}
        onPointCountChange={setPointCount}
        onMapStatusChange={setMapStatus}
        onEntryModeChange={(mode) => setByCoordinates(mode === "coordinates")}
        panel={{
          top: (
            <>
              <h1 className="text-[1.45rem] font-bold leading-snug text-[var(--as-ink)]">เพิ่มแปลง</h1>
              <FormInput
                label="ชื่อแปลง"
                value={name}
                onChange={(event) => setTypedName(event.target.value)}
                placeholder="กรุณากรอกชื่อแปลง"
                hint={name.trim() ? undefined : "ตั้งชื่อให้รู้ว่าเป็นแปลงไหน เช่น นาหลังบ้าน"}
                maxLength={200}
                aria-required="true"
              />
              {areas.length ? (
                <label className="block">
                  <span className="as-label">อยู่ในพื้นที่ไหน</span>
                  <select
                    className="as-input"
                    value={area}
                    // Resetting during a save would free the save button for a second one.
                    disabled={save.isPending || save.isSuccess}
                    onChange={(event) => {
                      setPickedArea(event.target.value);
                      // The last failure was about the area picked before.
                      save.reset();
                    }}
                  >
                    {areas.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
                    <option value={NEW_AREA}>+ พื้นที่ใหม่</option>
                  </select>
                </label>
              ) : null}
              {isNewArea ? (
                <>
                  <FormInput
                    label="ชื่อพื้นที่"
                    value={areaName}
                    onChange={(event) => setAreaName(event.target.value)}
                    placeholder="กรุณากรอกชื่อพื้นที่"
                    hint="ตั้งชื่อที่คุณจำง่าย หนึ่งพื้นที่มีได้หลายแปลง"
                    maxLength={200}
                    aria-required="true"
                  />
                  <FormInput label="จังหวัด (ไม่ใส่ก็ได้)" value={province} onChange={(event) => setProvince(event.target.value)} placeholder="เช่น เชียงใหม่" maxLength={120} />
                  {organizations.length > 1 ? (
                    <label className="block">
                      <span className="as-label">องค์กร</span>
                      <select className="as-input" value={organization} onChange={(event) => setPickedOrganization(event.target.value)}>
                        {organizations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                </>
              ) : null}
            </>
          ),
          bottom: (
            <div className={`${draw.foot} space-y-3`}>
              <p className="text-[0.9375rem] font-semibold text-[var(--as-ink)]" role="status">
                {save.isPaused ? "ไม่มีอินเทอร์เน็ต ต่อได้แล้วจะบันทึกให้เอง" : [missing ?? "พร้อมบันทึก", sizeText].filter(Boolean).join(" · ")}
              </p>
              {rai !== null && rai > LARGE_FIELD_RAI ? (
                <p className="text-sm font-semibold text-[var(--as-warning)]">ใหญ่กว่าแปลงทั่วไป ถ้าไม่ใช่ ให้ล้างขอบเขตแล้วซูมเข้าใกล้ก่อนวาด</p>
              ) : null}
              {save.isError ? (
                <p role="alert" className="rounded-[var(--as-radius-md)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] p-3 text-sm font-semibold text-[var(--as-danger)]">
                  {/* Once the area is made it is picked, so a new area still showing means that step failed. */}
                  {isNewArea ? "สร้างพื้นที่ไม่สำเร็จ กรุณาลองอีกครั้ง" : "บันทึกแปลงไม่สำเร็จ กรุณาตรวจสอบขอบเขตและลองอีกครั้ง"}
                </p>
              ) : null}
              <div className="flex gap-2.5">
                <Link href={wantedArea ? `/farms/${wantedArea}` : "/farms"} className={buttonClassName({ variant: "ghost", size: "lg", className: "flex-1" })}>
                  ยกเลิก
                </Link>
                <Button type="button" size="lg" className="flex-1" isLoading={save.isPending || save.isSuccess} loadingLabel="กำลังบันทึก…" disabled={missing !== null} onClick={() => save.mutate()}>
                  บันทึกแปลง
                </Button>
              </div>
            </div>
          )
        }}
      />
    </MapWorkspaceShell>
  );
}
