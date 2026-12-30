"use client";

import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buttonClassName } from "../../../components/Button";
import { AnswerPair, FieldHistoryDisclosure } from "../../../components/FieldEvidence";
import { FarmOverviewMap, type ChangeZone } from "../../../components/FarmOverviewMap";
import { FirstResult } from "../../../components/FirstResult";
import { FieldVisitControl } from "../../../components/FieldVisitControl";
import { MapCreditsDetails } from "../../../components/MapCredits";
import { LogoutButton, MapWorkspaceShell, mapWorkspaceStyles as styles } from "../../../components/MapWorkspaceShell";
import { NoticePage, SignInNotice } from "../../../components/NoticePage";
import { RecordSettings } from "../../../components/RecordSettings";
import { apiFetch } from "../../../lib/api";
import { areaSummary, useAreaStatuses } from "../../../lib/areaSummary";
import { changedShare, duplicateNameFieldIds, fieldAttention, fieldAttentionLabel, visitHeadline, wholeFieldExtent, zonePlacement, type FieldAttention } from "../../../lib/fieldAttention";
import { imageDate } from "../../../lib/imageDate";
import { useOrganizationPermission } from "../../../lib/permissions";
import { isTerminalAuthError, usePurgeOnTerminalAuth } from "../../../lib/tenantQueries";
import type { Farm, FarmInspectionOverviewItem, FieldBoundary, FieldChange, SatelliteLatest, User } from "../../../lib/types";

/** Upper bound on per-field change requests one farm map makes; the rest keep their outline only. */
const MAX_ZONE_FIELDS = 12;
/** A short list is read at a glance; only a longer one earns a search box. */
const SEARCH_FROM = 7;

const INSPECTION_RANK: Record<FarmInspectionOverviewItem["status"], number> = {
  NEEDS_INSPECTION: 0,
  AWAITING_CONFIRMATION: 1,
  MEASURED: 2,
  NOT_ASSESSABLE: 3,
  FIRST_OBSERVATION: 4,
  NO_ANALYSIS: 5
};

/** List order: fields still to visit, then visited ones, then the rest. */
function visitRank(item: FarmInspectionOverviewItem | undefined): number {
  if (!item) return 6;
  return fieldAttention(item) === "visited" ? 0.5 : INSPECTION_RANK[item.status];
}

type ZoneState = "loading" | "ready" | "missing" | "error";

/** The one answer for this field: go or not, where, and why. */
function FieldVerdict({
  attention,
  item,
  field,
  zone,
  zoneState,
  newestImageAt,
  visitControl
}: {
  attention: FieldAttention;
  item: FarmInspectionOverviewItem | undefined;
  field: FieldBoundary;
  zone: ChangeZone | undefined;
  zoneState: ZoneState;
  /** When the newest image found for this field was taken, measured or not. */
  newestImageAt?: string;
  /** Absent for accounts that may not change this field. */
  visitControl?: (focusResult: () => void) => ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const areaRai = zone?.areaRai ?? item?.changed_area_rai ?? null;
  const extent = wholeFieldExtent(areaRai, field.area_rai);
  const places = zone && !extent ? zonePlacement(field.geometry, zone.geometry) : [];
  const share = changedShare(areaRai, field.area_rai);
  const latest = item?.latest_acquired_at ? imageDate(item.latest_acquired_at) : null;
  const previous = item?.previous_acquired_at ? imageDate(item.previous_acquired_at) : null;
  // The answer never passes for one about an image it was not made from.
  const newer = latest && newestImageAt && Date.parse(newestImageAt) > Date.parse(item!.latest_acquired_at!) ? imageDate(newestImageAt) : null;
  // FIRST_OBSERVATION and NO_ANALYSIS share an attention value but not a meaning.
  const notMeasured = item?.status === "FIRST_OBSERVATION"
    ? { title: "ยังบอกไม่ได้", body: `มีภาพ${latest ? ` ${latest} ` : ""}ภาพเดียว รออีกภาพมาเทียบ` }
    : { title: "ยังบอกไม่ได้", body: "ยังไม่ได้วัดความเขียวของแปลงนี้" };
  // A field that got greener says so first: the small drop alone would read as bad news.
  const greener = item?.change_guidance?.code === "INCREASED";
  const smallDrop = areaRai && share ? `เขียวน้อยลงแค่${share.replace(/^ประมาณ /, " ")}` : null;
  const clearBody = greener
    ? `โดยรวมเขียวขึ้น${smallDrop ? ` มีบางส่วน${smallDrop}` : ""}`
    : smallDrop ?? "ไม่มีส่วนไหนเขียวน้อยลงชัดเจน";
  const copy = {
    attention: {
      title: visitHeadline(extent, places),
      body: `${zone ? "ส่วนสีส้มเขียวน้อยลง" : "บางส่วนเขียวน้อยลง"}${share ? ` ${share}` : ""}`
    },
    visited: { title: "ไปดูแล้ว", body: "ถ้าภาพรอบใหม่เขียวน้อยลงอีก จะบอกให้ไปดูใหม่" },
    // A drop too small to go for is still said: the picture shows it.
    clear: { title: "ยังไม่ต้องไป", body: `${latest ? `ภาพ ${latest} ${previous ? `เทียบกับ ${previous} ` : ""}` : ""}${clearBody}` },
    // The server uses this status for more than one reason, so no cause (such as cloud) is named.
    insufficient: item?.status === "AWAITING_CONFIRMATION" ? {
      title: "รอภาพถัดไปยืนยัน",
      body: `${latest ? `ภาพ ${latest} ` : ""}เขียวน้อยลงมากเกือบทั้งส่วนที่วัดได้ในครั้งเดียว ภาพอาจไม่ชัด หรือเพิ่งเก็บเกี่ยว ถ้าไม่ใช่ ไปดูได้เลย`
    } : { title: "ยังบอกไม่ได้", body: "ภาพล่าสุดยังเทียบกับครั้งก่อนไม่ได้ รอภาพรอบใหม่" },
    awaiting: notMeasured,
    pending: notMeasured
  }[attention];
  return (
    <section className={styles.verdict} data-attention={attention} aria-label="สรุปแปลงนี้">
      <h3 ref={titleRef} tabIndex={-1}>{copy.title}</h3>
      <p>{copy.body}</p>
      {newer && newer !== latest ? <p>มีภาพใหม่ {newer} แต่ยังใช้บอกผลไม่ได้ ผลนี้มาจากภาพ {latest}</p> : null}
      {attention === "attention" && !zone && zoneState !== "missing" ? (
        <p className={styles.verdictPlace} role="status">{zoneState === "loading" ? "กำลังหาว่าอยู่ตรงไหนของแปลง…" : "ยังโหลดตำแหน่งในแปลงไม่ได้"}</p>
      ) : null}
      {attention === "attention" || attention === "visited"
        // The pressed button goes away once saved, so focus moves to the new answer.
        ? visitControl?.(() => titleRef.current?.focus({ preventScroll: true }))
        : null}
    </section>
  );
}

/** The area's name; opening it lists the other areas and the few things that belong to the area itself. */
function AreaMenu({ farm, userId, farms, canManage, onEdit, creditsHostRef }: {
  farm: Farm;
  userId: string;
  farms: Farm[];
  canManage: boolean;
  onEdit: () => void;
  creditsHostRef: React.RefObject<HTMLDivElement | null>;
}) {
  const others = useAreaStatuses(userId, farms.filter((item) => item.id !== farm.id));
  const waiting = others.filter((area) => area.summary?.attention);
  return (
    <>
      <h1 className={styles.areaTitle}>{farm.name}</h1>
      {/* Another area with work to do is said here, or it would stay unseen. */}
      {waiting.map((area) => (
        <Link key={area.farm.id} href={`/farms/${area.farm.id}`} className={styles.otherArea}>
          <span><strong>{area.farm.name}</strong> {area.summary!.text}</span><span aria-hidden="true">→</span>
        </Link>
      ))}
      <details className={styles.areaMenu}>
        <summary>{others.length ? "เปลี่ยนหรือแก้ไขพื้นที่" : "ตัวเลือกพื้นที่"}</summary>
        {others.length ? (
          <ul aria-label="พื้นที่อื่น">
            {others.map((area) => (
              <li key={area.farm.id}>
                <Link href={`/farms/${area.farm.id}`}>
                  <strong>{area.farm.name}</strong>
                  <small>{area.summary?.text ?? (area.settled ? "ยังอ่านผลไม่ได้" : "กำลังอ่านผล…")}</small>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {canManage ? <button type="button" onClick={onEdit}>แก้ไขพื้นที่นี้</button> : null}
        <label className={styles.opaqueOption}>
          <input type="checkbox" /> ใช้พื้นทึบ
        </label>
        <MapCreditsDetails hostRef={creditsHostRef} />
      </details>
    </>
  );
}

export default function FarmDetailPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const wantedFieldId = search.get("field");
  const wantedEdit = search.get("edit");
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(wantedFieldId);
  const [satelliteTerminalAuth, setSatelliteTerminalAuth] = useState(false);
  const [fieldSearch, setFieldSearch] = useState("");
  // Phones fold both parts away: the list behind one line, the answer down to its headline.
  const [listOpen, setListOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [editing, setEditing] = useState<"area" | "field" | null>(wantedEdit === "area" || wantedEdit === "field" ? wantedEdit : null);
  // A ref, not state: a render after an expired session clears its queries would bring the farm back.
  const creditsHostRef = useRef<HTMLDivElement | null>(null);
  const fieldRowRefs = useRef<Record<string, HTMLLIElement | null>>({});

  const identity = useQuery({
    queryKey: ["current-user"],
    queryFn: ({ signal }) => apiFetch<User>("/api/v1/auth/me", { signal }),
    retry: false
  });
  const identitySettled = identity.isSuccess && !identity.isFetching;
  const farm = useQuery({
    queryKey: ["farm", identity.data?.id, params.id],
    queryFn: ({ signal }) => apiFetch<Farm>(`/api/v1/farms/${params.id}`, { signal }),
    enabled: identitySettled && Boolean(params.id),
    retry: false
  });
  const farms = useQuery({
    queryKey: ["farms", identity.data?.id],
    queryFn: ({ signal }) => apiFetch<Farm[]>("/api/v1/farms", { signal }),
    enabled: identitySettled,
    retry: false
  });
  const fields = useQuery({
    queryKey: ["fields", identity.data?.id, params.id],
    queryFn: ({ signal }) => apiFetch<FieldBoundary[]>(`/api/v1/farms/${params.id}/fields`, { signal }),
    enabled: identitySettled && Boolean(params.id),
    retry: false
  });
  const inspectionOverview = useQuery({
    queryKey: ["farm-inspection-overview", identity.data?.id, params.id],
    queryFn: ({ signal }) => apiFetch<FarmInspectionOverviewItem[]>(`/api/v1/farms/${params.id}/inspection-overview`, { signal }),
    enabled: identitySettled && farm.isSuccess && fields.isSuccess && Boolean(params.id),
    retry: false
  });
  const permission = useOrganizationPermission(farm.data?.organization_id);
  const inspectionByField = useMemo(() => new Map(
    (inspectionOverview.data ?? []).map((item) => [item.field_id, item])
  ), [inspectionOverview.data]);
  const orderedFields = useMemo(() => {
    if (!fields.isSuccess) return [];
    if (!inspectionOverview.isSuccess) return fields.data;
    return [...fields.data].sort((left, right) => {
      const leftEvidence = inspectionByField.get(left.id);
      const rightEvidence = inspectionByField.get(right.id);
      const leftRank = visitRank(leftEvidence);
      const rightRank = visitRank(rightEvidence);
      if (leftRank !== rightRank) return leftRank - rightRank;
      const areaDelta = (rightEvidence?.changed_area_rai ?? 0) - (leftEvidence?.changed_area_rai ?? 0);
      if (areaDelta !== 0) return areaDelta;
      return left.name.localeCompare(right.name, "th-TH");
    });
  }, [fields.data, fields.isSuccess, inspectionByField, inspectionOverview.isSuccess]);
  // One source of truth for "visit this field": the server status, mapped once.
  const attentionByFieldId = useMemo(() => {
    const entries: Record<string, FieldAttention> = {};
    for (const field of fields.data ?? []) entries[field.id] = fieldAttention(inspectionByField.get(field.id));
    return entries;
  }, [fields.data, inspectionByField]);
  const priorityFieldIds = useMemo(
    () => orderedFields.filter((field) => attentionByFieldId[field.id] === "attention").map((field) => field.id),
    [attentionByFieldId, orderedFields]
  );
  const duplicateNameIds = useMemo(() => duplicateNameFieldIds(fields.data ?? []), [fields.data]);
  // Where inside each field to look: the server's cached changed-area polygons for the latest pair.
  const zoneTargets = useMemo(() => priorityFieldIds
    .map((fieldId) => inspectionByField.get(fieldId))
    .filter((item): item is FarmInspectionOverviewItem & { previous_observation_id: string; latest_observation_id: string } =>
      Boolean(item?.previous_observation_id && item.latest_observation_id))
    .slice(0, MAX_ZONE_FIELDS), [inspectionByField, priorityFieldIds]);
  const combineZones = useCallback((results: UseQueryResult<FieldChange>[]) => {
    const zones: ChangeZone[] = [];
    // One state per requested field, so a slow or failed field never speaks for another.
    const states: Record<string, ZoneState> = {};
    results.forEach((result, index) => {
      const target = zoneTargets[index];
      if (!target) return;
      const change = result.data;
      if (result.isError) {
        states[target.field_id] = "error";
      } else if (!change) {
        states[target.field_id] = "loading";
      } else if (
        change.field_id === target.field_id
        && change.before_observation_id === target.previous_observation_id
        && change.after_observation_id === target.latest_observation_id
        && change.status === "USABLE"
        && change.geometry
      ) {
        zones.push({ fieldId: change.field_id, geometry: change.geometry, areaRai: change.changed_area_rai });
        states[target.field_id] = "ready";
      } else {
        states[target.field_id] = "missing";
      }
    });
    return { zones, states, errors: results.map((result) => result.error).filter(Boolean) };
  }, [zoneTargets]);
  const changeZones = useQueries({
    queries: zoneTargets.map((target) => ({
      queryKey: ["field-change", identity.data?.id, target.field_id, target.previous_observation_id, target.latest_observation_id],
      queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch<FieldChange>(
        `/api/v1/fields/${target.field_id}/change?${new URLSearchParams({
          before: target.previous_observation_id,
          after: target.latest_observation_id
        })}`,
        { signal }
      ),
      enabled: identitySettled,
      retry: false,
      staleTime: 5 * 60_000
    })),
    combine: combineZones
  });
  const selectedField = fields.isSuccess
    ? fields.data.find((field) => field.id === selectedFieldId) ?? null
    : null;
  const selectedInspection = selectedField ? inspectionByField.get(selectedField.id) : undefined;
  const selectedZone = selectedField ? changeZones.zones.find((zone) => zone.fieldId === selectedField.id) : undefined;
  // Fields never requested (no observation pair, or past the request cap) have no zone to wait for.
  const selectedZoneState: ZoneState = selectedField ? changeZones.states[selectedField.id] ?? "missing" : "missing";
  const visibleFields = useMemo(() => {
    const query = fieldSearch.trim().toLocaleLowerCase("th-TH");
    if (!query) return orderedFields;
    return orderedFields.filter((field) => field.name.toLocaleLowerCase("th-TH").includes(query));
  }, [fieldSearch, orderedFields]);
  const filteredFieldIds = fieldSearch.trim() ? visibleFields.map((field) => field.id) : null;
  const satelliteLatest = useQuery({
    queryKey: ["satellite-latest", identity.data?.id, selectedField?.id],
    queryFn: ({ signal }) => apiFetch<SatelliteLatest>(`/api/v1/fields/${selectedField!.id}/satellite/latest`, { signal }),
    enabled: identitySettled && Boolean(selectedField),
    retry: false
  });
  const latestIsDemoSource = satelliteLatest.data?.status === "available"
    && satelliteLatest.data.field_id === selectedField?.id
    && satelliteLatest.data.acquisition.provider === "agriscope-demo";
  const terminalAuth = satelliteTerminalAuth || [identity.error, farm.error, farms.error, fields.error, permission.error, satelliteLatest.error, inspectionOverview.error, ...changeZones.errors].some(isTerminalAuthError);
  const selectField = (fieldId: string) => {
    if (fieldSearch.trim() && !visibleFields.some((field) => field.id === fieldId)) setFieldSearch("");
    setListOpen(false);
    setPanelOpen(true);
    setEditing(null);
    setSelectedFieldId(fieldId);
    // The address names the open field, so a reload or a shared link opens the same one.
    window.history.replaceState(null, "", `/farms/${params.id}?field=${fieldId}`);
  };
  const handleSatelliteTerminalAuth = useCallback(() => setSatelliteTerminalAuth(true), []);
  const selectedAttention = selectedField ? attentionByFieldId[selectedField.id] : undefined;
  const closeEdit = () => {
    setEditing(null);
    if (wantedEdit) window.history.replaceState(null, "", `/farms/${params.id}${selectedFieldId ? `?field=${selectedFieldId}` : ""}`);
  };
  const editPermission = { canManage: permission.canManage, permissionPending: permission.isLoading, permissionError: permission.isError };
  const summary = inspectionOverview.isSuccess ? areaSummary(inspectionOverview.data) : null;

  const shownFarmId = useRef(params.id);
  useEffect(() => {
    if (shownFarmId.current === params.id) return;
    shownFarmId.current = params.id;
    setSelectedFieldId(wantedFieldId);
    setSatelliteTerminalAuth(false);
    setFieldSearch("");
    setListOpen(false);
    setPanelOpen(true);
    setEditing(null);
  }, [params.id, wantedFieldId]);

  // One field is always open, starting with the first to visit: the page answers before any tap.
  useEffect(() => {
    if (selectedFieldId || !fields.data?.length || !(inspectionOverview.isSuccess || inspectionOverview.isError)) return;
    setSelectedFieldId(orderedFields[0]?.id ?? fields.data[0].id);
  }, [fields.data, inspectionOverview.isError, inspectionOverview.isSuccess, orderedFields, selectedFieldId]);

  useEffect(() => {
    if (selectedFieldId && fields.isSuccess && !fields.data.some((field) => field.id === selectedFieldId)) {
      setSelectedFieldId(null);
    }
  }, [fields.data, fields.isSuccess, selectedFieldId]);

  useEffect(() => {
    if (!selectedFieldId || window.matchMedia("(max-width: 960px)").matches) return;
    fieldRowRefs.current[selectedFieldId]?.scrollIntoView({ block: "nearest" });
  }, [selectedFieldId, visibleFields]);

  usePurgeOnTerminalAuth(terminalAuth);

  if (terminalAuth) return <SignInNotice />;
  if (identity.isError) {
    return (
      <NoticePage title="ตรวจสอบบัญชีไม่สำเร็จ" description="ยังเปิดแปลงไม่ได้ ลองใหม่อีกครั้ง" role="alert">
        <Link href="/login?mode=login" className={buttonClassName({ size: "lg", className: "as-auth-submit" })}>กลับไปเข้าสู่ระบบ</Link>
      </NoticePage>
    );
  }
  if (identitySettled && farm.isError) {
    return (
      <NoticePage title="ไม่พบแปลงหรือคุณไม่มีสิทธิ์เข้าถึง" description="แปลงอาจถูกลบไปแล้ว หรือบัญชีนี้ไม่มีสิทธิ์เปิด" role="alert">
        <Link href="/farms" className={buttonClassName({ size: "lg", className: "as-auth-submit" })}>ไปแปลงของฉัน</Link>
      </NoticePage>
    );
  }

  return (
    <MapWorkspaceShell accountLabel={null} showNav={false}>
      {identity.isPending || identity.isFetching ? (
        <CenteredState label="กำลังตรวจสอบบัญชี…" />
      ) : null}
      {identitySettled && farm.isPending ? (
        <CenteredState label="กำลังเปิดแผนที่แปลง..." />
      ) : null}
      {identitySettled && farm.isSuccess ? (
        <div className={styles.workspace} data-has-inspector={selectedField ? "true" : "false"} data-list-open={listOpen || undefined}>
          <aside className={`${styles.rail} ${styles.scrollPane}`} aria-label="แปลงทั้งหมด">
            <button
              type="button"
              className={styles.railToggle}
              data-tone={summary?.tone ?? "unknown"}
              aria-expanded={listOpen}
              aria-controls="field-list"
              onClick={() => setListOpen((open) => !open)}
            >
              <span>{summary?.text ?? (inspectionOverview.isError ? "ยังอ่านผลไม่ได้" : farm.data.name)}</span>
            </button>
            <div id="field-list" className={styles.railBody}>
            <AreaMenu
              key={farm.data.id}
              farm={farm.data}
              userId={identity.data.id}
              farms={farms.data ?? []}
              canManage={permission.canManage}
              onEdit={() => setEditing("area")}
              creditsHostRef={creditsHostRef}
            />
            {(fields.data?.length ?? 0) >= SEARCH_FROM ? (
              <label className={styles.searchLabel}>
                <span>ค้นหาแปลง</span>
                <input
                  className={styles.fieldSearch}
                  type="search"
                  value={fieldSearch}
                  onChange={(event) => setFieldSearch(event.target.value)}
                  placeholder="ค้นหาแปลง..."
                />
              </label>
            ) : null}
            {fields.isPending ? <p className={styles.meta}>กำลังโหลดแปลงที่บันทึกไว้...</p> : null}
            {fields.isError ? <p className={styles.meta}>โหลดข้อมูลแปลงไม่สำเร็จ กรุณาลองใหม่ภายหลัง</p> : null}
            {permission.isError ? (
              <p className={styles.meta} role="alert">
                ตรวจสอบสิทธิ์การจัดการไม่สำเร็จ ระบบจึงซ่อนปุ่มเพิ่มแปลง
              </p>
            ) : null}
            {fields.isSuccess && inspectionOverview.isPending ? (
              <p className={styles.meta} role="status">กำลังอ่านผล…</p>
            ) : null}
            {inspectionOverview.isError && !isTerminalAuthError(inspectionOverview.error) ? (
              <p className={styles.meta} role="alert">
                ยังอ่านไม่ได้ว่าแปลงไหนควรไปดู ลองเปิดหน้านี้ใหม่
              </p>
            ) : null}
            {!fields.isPending && !fields.isError && fields.data?.length && visibleFields.length ? (
              <ul className={styles.fieldList} aria-label="แปลงที่บันทึกไว้">
                {visibleFields.map((field) => {
                  const active = field.id === selectedField?.id;
                  const evidence = inspectionByField.get(field.id);
                  return (
                    <li
                      key={field.id}
                      ref={(element) => {
                        fieldRowRefs.current[field.id] = element;
                      }}
                      className={styles.fieldItem}
                    >
                      <button
                        type="button"
                        className={styles.fieldButton}
                        aria-pressed={active}
                        data-inspection-priority={attentionByFieldId[field.id] === "attention" ? "true" : "false"}
                        onClick={() => selectField(field.id)}
                      >
                        <span className={styles.fieldName}>
                          {field.name}
                          {duplicateNameIds.has(field.id) ? <span className={styles.duplicateName}>ชื่อซ้ำ</span> : null}
                        </span>
                        <span
                          className={styles.fieldEvidence}
                          data-inspection-status={evidence?.status ?? "LOADING"}
                          data-attention={attentionByFieldId[field.id] ?? "pending"}
                        >
                          {!evidence && inspectionOverview.isError ? "ยังอ่านผลไม่ได้" : fieldAttentionLabel(evidence)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {duplicateNameIds.size ? (
              <p className={styles.duplicateNote}>มีชื่อแปลงซ้ำกัน ตั้งชื่อให้ต่างกันจะช่วยไม่ให้ไปผิดแปลง</p>
            ) : null}
            {!fields.isPending && !fields.isError && fields.data?.length && !visibleFields.length ? (
              <p className={styles.meta}>ไม่พบแปลงที่ตรงกับคำค้น</p>
            ) : null}
            {!fields.isPending && !fields.isError && !fields.data?.length ? (
              <p className={styles.meta}>ยังไม่มีขอบเขตแปลงที่บันทึกไว้ในพื้นที่นี้</p>
            ) : null}
            {permission.canManage ? (
              <Link
                href={`/farms/new?farm=${farm.data.id}`}
                className={styles.railAddLink}
              >
                {fields.data?.length ? "+ เพิ่มแปลง" : "+ เพิ่มแปลงแรก"}
              </Link>
            ) : null}
            <div className={styles.railFoot}><LogoutButton /></div>
            </div>
          </aside>

          <section className={styles.mapPane} aria-label="แผนที่แปลง">
            {fields.isPending ? (
              <div className={styles.mapState} role="status">กำลังโหลดแปลงที่บันทึกไว้...</div>
            ) : fields.isError ? (
              <div className={styles.mapState} role="alert">
                <strong>โหลดข้อมูลแปลงไม่สำเร็จ</strong>
                <span>ยังไม่สามารถแสดงขอบเขตจริงของแปลงได้</span>
              </div>
            ) : (
              <FarmOverviewMap
                fields={fields.data ?? []}
                selectedFieldId={selectedField?.id ?? null}
                onSelect={selectField}
                ariaLabel="Field map"
                visibleFieldIds={filteredFieldIds}
                fieldAttention={inspectionOverview.isSuccess ? attentionByFieldId : undefined}
                changeZones={changeZones.zones}
                creditsHostRef={creditsHostRef}
                emptyMessage={fields.data?.length ? undefined : "ยังไม่มีแปลงในพื้นที่นี้"}
                emptyDetail={
                  fields.data?.length || permission.canManage ? undefined : "เมื่อเจ้าของเพิ่มแปลงแล้ว จะเห็นบนแผนที่นี้"
                }
                emptyAction={permission.canManage ? (
                  <Link href={`/farms/new?farm=${farm.data.id}`} className={buttonClassName({})}>วาดแปลงแรก</Link>
                ) : undefined}
              />
            )}
          </section>

          {selectedField ? (
            <aside
              className={`${styles.inspector} ${styles.scrollPane}`}
              aria-label="รายละเอียดแปลงที่เลือก"
              data-inspector-field-id={selectedField.id}
              data-folded={panelOpen ? undefined : "true"}
            >
              <div className={styles.inspectorHead}>
                <h2 className={styles.title}>{selectedField.name}</h2>
                {permission.canManage ? (
                  <button type="button" className={styles.editLink} aria-label={`แก้ไข ${selectedField.name}`} onClick={() => setEditing("field")}>แก้ไข</button>
                ) : null}
                <button
                  type="button"
                  className={styles.foldButton}
                  aria-expanded={panelOpen}
                  aria-label={panelOpen ? "ย่อเพื่อดูแผนที่" : "ขยายรายละเอียด"}
                  onClick={() => setPanelOpen((open) => !open)}
                />
              </div>
              {latestIsDemoSource ? <p className={styles.demoNote}>ข้อมูลจำลอง ไม่ใช่ภาพจริง</p> : null}
              {inspectionOverview.isError ? (
                <section className={styles.verdict} data-attention="error" aria-label="สรุปแปลงนี้">
                  <h3>ยังโหลดผลไม่ได้</h3>
                  <p>แผนที่ยังใช้ได้</p>
                  <button type="button" className={styles.visitUndo} onClick={() => void inspectionOverview.refetch()}>ลองอีกครั้ง</button>
                </section>
              ) : !inspectionOverview.isSuccess ? (
                <section className={styles.verdict} data-attention="pending" aria-label="สรุปแปลงนี้">
                  <h3>กำลังอ่านผล…</h3>
                </section>
              ) : (selectedInspection?.status === "NO_ANALYSIS" || selectedInspection?.status === "FIRST_OBSERVATION") && !latestIsDemoSource ? (
                <FirstResult
                  key={selectedField.id}
                  fieldId={selectedField.id}
                  identityId={identity.data.id}
                  item={selectedInspection}
                  ready={!satelliteLatest.isPending && !permission.isLoading}
                  canManage={permission.canManage}
                  onTerminalAuth={handleSatelliteTerminalAuth}
                />
              ) : (
                <FieldVerdict
                  attention={attentionByFieldId[selectedField.id] ?? "pending"}
                  item={selectedInspection}
                  field={selectedField}
                  zone={selectedZone}
                  zoneState={selectedZoneState}
                  newestImageAt={satelliteLatest.data?.status === "available" && satelliteLatest.data.field_id === selectedField.id ? satelliteLatest.data.acquisition.acquired_at : undefined}
                  visitControl={permission.canManage && selectedInspection?.latest_observation_id ? (focusResult) => (
                    <FieldVisitControl
                      key={`${selectedField.id}:${selectedInspection.latest_observation_id}`}
                      overviewKey={["farm-inspection-overview", identity.data?.id, params.id]}
                      fieldId={selectedField.id}
                      observationId={selectedInspection.latest_observation_id!}
                      visited={Boolean(selectedInspection.visited_at)}
                      onSaved={focusResult}
                      onTerminalAuth={handleSatelliteTerminalAuth}
                    />
                  ) : undefined}
                />
              )}
              <div className={styles.inspectorMore}>
                {selectedAttention === "attention" ? (
                  <>
                    <AnswerPair
                      key={selectedField.id}
                      field={selectedField}
                      identityId={identity.data.id}
                      item={selectedInspection}
                      zone={selectedZone?.geometry ?? null}
                      onTerminalAuth={handleSatelliteTerminalAuth}
                    />
                    <p className={styles.plainNote}>ดาวเทียมไม่รู้สาเหตุ ต้องไปดูด้วยตาเอง</p>
                  </>
                ) : null}
                <FieldHistoryDisclosure
                  key={`history:${selectedField.id}`}
                  field={selectedField}
                  identityId={identity.data.id}
                  item={selectedInspection}
                  pairShownAbove={selectedAttention === "attention"}
                  onTerminalAuth={handleSatelliteTerminalAuth}
                />
              </div>
            </aside>
          ) : null}
          {editing === "area" ? (
            <RecordSettings
              key={farm.data.id}
              kind="พื้นที่"
              record={farm.data}
              withProvince
              {...editPermission}
              save={(values) => apiFetch(`/api/v1/farms/${farm.data.id}`, { method: "PATCH", body: JSON.stringify(values) })}
              remove={() => apiFetch<void>(`/api/v1/farms/${farm.data.id}`, { method: "DELETE" })}
              onClose={closeEdit}
              onDeleted={() => {
                // Drop it first: /farms opens an area from this list.
                queryClient.setQueryData<Farm[]>(["farms", identity.data.id], (items) => items?.filter((item) => item.id !== farm.data.id));
                router.replace("/farms");
              }}
            />
          ) : editing === "field" && selectedField ? (
            <RecordSettings
              key={selectedField.id}
              kind="แปลง"
              record={selectedField}
              {...editPermission}
              save={(values) => apiFetch(`/api/v1/fields/${selectedField.id}`, { method: "PATCH", body: JSON.stringify(values) })}
              remove={() => apiFetch<void>(`/api/v1/fields/${selectedField.id}`, { method: "DELETE" })}
              onClose={closeEdit}
              onDeleted={() => {
                closeEdit();
                // Drop it first: clearing the choice opens the first field in this list.
                queryClient.setQueryData<FieldBoundary[]>(["fields", identity.data.id, params.id], (items) => items?.filter((item) => item.id !== selectedField.id));
                setSelectedFieldId(null);
                window.history.replaceState(null, "", `/farms/${params.id}`);
              }}
            />
          ) : null}
        </div>
      ) : null}
    </MapWorkspaceShell>
  );
}

function CenteredState({ label }: { label: string }) {
  return (
    <div className={styles.emptySurface}>
      <section className={styles.emptyCard} role="status"><p className={styles.meta}>{label}</p></section>
    </div>
  );
}
