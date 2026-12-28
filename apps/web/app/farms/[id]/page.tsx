"use client";

import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buttonClassName } from "../../../components/Button";
import { MaeHiaEvidence } from "../../../components/MaeHiaEvidence";
import { MapCreditsDetails } from "../../../components/MapCredits";
import { FarmOverviewMap } from "../../../components/FarmOverviewMap";
import { MapWorkspaceShell, mapWorkspaceStyles as styles } from "../../../components/MapWorkspaceShell";
import { FieldVisitControl } from "../../../components/FieldVisitControl";
import { SatelliteStatusCard } from "../../../components/SatelliteStatusCard";
import { TodayCard, type TodayImagery, type TodayTone } from "../../../components/TodayCard";
import { ApiError, apiFetch } from "../../../lib/api";
import { archivedPhoto, matchesMaeHiaWindow } from "../../../lib/archivedPhoto";
import { duplicateNameFieldIds, fieldAttention, fieldAttentionLabel, fieldRai, friendlyRai, wholeFieldExtent, zonePlacement, type FieldAttention } from "../../../lib/fieldAttention";
import { useOrganizationPermission } from "../../../lib/permissions";
import type { ChangeZone } from "../../../components/FarmOverviewMap";
import { NdviGuidanceNote } from "../../../components/NdviGuidanceNote";
import type { Farm, FarmInspectionOverviewItem, FieldBoundary, FieldChange, SatelliteLatest, User } from "../../../lib/types";

const AUTH_FAILURES = new Set(["authentication_required", "invalid_refresh_token"]);
const DEFAULT_SELECTION_KEY = ["farm-default-selection-used"] as const;
/** Upper bound on per-field change requests one farm map makes; the rest keep their outline only. */
const MAX_ZONE_FIELDS = 12;
const TENANT_QUERY_ROOTS = new Set([
  "current-user",
  "farms",
  "farm",
  "fields",
  "field",
  "organizations",
  "organization-members",
  "satellite-latest",
  "observations",
  "farm-inspection-overview",
  "field-change"
]);

function isTerminalAuthError(error: unknown): error is ApiError {
  return error instanceof ApiError && AUTH_FAILURES.has(error.code);
}

const INSPECTION_RANK: Record<FarmInspectionOverviewItem["status"], number> = {
  NEEDS_INSPECTION: 0,
  MEASURED: 1,
  NOT_ASSESSABLE: 2,
  FIRST_OBSERVATION: 3,
  NO_ANALYSIS: 4
};

/** List order: fields still to visit, then visited ones, then the rest. */
function visitRank(item: FarmInspectionOverviewItem | undefined): number {
  if (!item) return 5;
  return fieldAttention(item) === "visited" ? 0.5 : INSPECTION_RANK[item.status];
}

const thaiDate = (value: string) =>
  new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));

/** A person's own action reads in their local day, unlike satellite dates, which are UTC days. */
const thaiLocalDate = (value: string) =>
  new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" }).format(new Date(value));

function inspectionTitle(item: FarmInspectionOverviewItem | undefined) {
  if (!item) return "กำลังอ่านหลักฐานล่าสุด…";
  if (item.status === "NEEDS_INSPECTION" || item.status === "MEASURED") {
    const delta = item.ndvi_delta;
    if (delta === null) return "มีผลเปรียบเทียบสองวัน";

    const magnitude = Math.abs(delta);
    const value = magnitude < 0.001 ? "น้อยกว่า 0.001" : new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 }).format(magnitude);
    return <>
      <span className={styles.readingLabel}>ดัชนีพืชพรรณ (NDVI)</span>{" "}
      <span className={styles.reading}>{delta === 0 ? "เท่าเดิม" : <>
        <span className={styles.direction}>{delta < 0 ? "ลดลง" : "เพิ่มขึ้น"}</span>{" "}{value}
      </>}</span>
    </>;
  }
  if (item.status === "NOT_ASSESSABLE") return "ข้อมูลยังไม่พอสำหรับเปรียบเทียบ";
  if (item.status === "FIRST_OBSERVATION") return "รอข้อมูลเปรียบเทียบอีกครั้ง";
  return "ยังไม่มีผลวัดที่บันทึกไว้";
}

function inspectionDetail(item: FarmInspectionOverviewItem | undefined) {
  if (!item) return "กำลังอ่านผลวัดที่บันทึกไว้";
  if (item.status === "NO_ANALYSIS") {
    return "ยังไม่มีผล NDVI ที่ผ่านเกณฑ์และบันทึกไว้สำหรับขอบเขตปัจจุบัน";
  }
  if (item.status === "FIRST_OBSERVATION") {
    return item.latest_acquired_at
      ? "มีผลวัดล่าสุดวันที่ " + thaiDate(item.latest_acquired_at) + " แต่ยังไม่มีคู่เปรียบเทียบ"
      : "มีผลวัดหนึ่งครั้ง แต่ยังไม่มีคู่เปรียบเทียบ";
  }
  if (item.status === "NOT_ASSESSABLE") {
    // The server uses this status for more than one reason, so no cause is named here.
    return "ยังเทียบผลวัดสองครั้งนี้ไม่ได้";
  }
  const dates = item.previous_acquired_at && item.latest_acquired_at
    ? thaiDate(item.previous_acquired_at) + " → " + thaiDate(item.latest_acquired_at)
    : "คู่ภาพล่าสุด";
  const area = item.status === "NEEDS_INSPECTION" && item.changed_area_rai !== null
    ? " · พื้นที่ที่ค่าลดลงถึงเกณฑ์ " + item.changed_area_rai.toFixed(2) + " ไร่"
    : "";
  return dates + " · เทียบเฉพาะพื้นที่ที่วัดได้ทั้งสองวัน" + area;
}
type ZoneState = "loading" | "ready" | "missing" | "error";

/** The plain-language answer at the top of the field panel: go or not, where, and what to look at. */
function FieldVerdict({
  attention,
  item,
  field,
  zone,
  zoneState,
  visitControl
}: {
  attention: FieldAttention;
  item: FarmInspectionOverviewItem | undefined;
  field: FieldBoundary;
  zone: ChangeZone | undefined;
  zoneState: ZoneState;
  /** Absent for accounts that may not change this field. */
  visitControl?: (focusResult: () => void) => ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const areaRai = zone?.areaRai ?? item?.changed_area_rai ?? null;
  const extent = wholeFieldExtent(areaRai, field.area_rai);
  const places = zone && !extent ? zonePlacement(field.geometry, zone.geometry) : [];
  // FIRST_OBSERVATION and NO_ANALYSIS share an attention value but not a meaning.
  const notMeasured = item?.status === "FIRST_OBSERVATION"
    ? { title: "เพิ่งวัดได้ครั้งแรก", body: "ต้องวัดได้อีกครั้งจึงจะเทียบได้ว่าควรไปดูไหม" }
    : { title: "ยังไม่มีผลวัด", body: "ยังไม่มีผลวัดความเขียวของแปลงนี้" };
  const copy = {
    attention: {
      title: "ควรไปดูแปลงนี้",
      body: areaRai === null
        ? "พืชบางส่วนเขียวน้อยลงกว่าครั้งก่อน"
        : extent
          ? `พืชเขียวน้อยลงกว่าครั้งก่อน${extent} ${friendlyRai(areaRai)}`
          : `พืชบางส่วนเขียวน้อยลงกว่าครั้งก่อน ${friendlyRai(areaRai)} (ทั้งแปลง ${fieldRai(field.area_rai)})`
    },
    visited: {
      title: "ไปดูแล้ว",
      body: `${item?.visited_at ? `บันทึกเมื่อ ${thaiLocalDate(item.visited_at)} · ` : ""}ถ้าภาพรอบใหม่เขียวน้อยลงอีก จะบอกให้ไปดูใหม่`
    },
    clear: { title: "ยังไม่ต้องไปดู", body: "เทียบกับครั้งก่อน ไม่มีส่วนไหนเขียวน้อยลงจนน่าห่วง" },
    insufficient: { title: "ยังบอกไม่ได้", body: "ข้อมูลล่าสุดยังไม่พอ จึงยังบอกไม่ได้ว่าควรไปดูไหม" },
    awaiting: notMeasured,
    pending: notMeasured
  }[attention];
  return (
    <section className={styles.verdict} data-attention={attention} aria-label="สรุปแปลงนี้">
      <h3 ref={titleRef} tabIndex={-1}>{copy.title}</h3>
      <p>{copy.body}</p>
      {attention === "attention" ? (
        <>
          <p className={styles.verdictWhere} data-zone-state={extent ? "ready" : places.length ? "ready" : zoneState === "ready" ? "missing" : zoneState}>
            <span>ไปดูที่</span>
            <strong>
              {extent
                ? extent
                : places.length
                ? places.map((place) => place === "กลางแปลง" ? place : `${place}ของแปลง`).join(" และ ")
                : zoneState === "loading"
                  ? "กำลังหาจุดที่ลดลง…"
                  : zoneState === "error"
                    ? "ยังโหลดตำแหน่งจุดที่ลดลงไม่ได้"
                    : "ยังระบุตำแหน่งในแปลงไม่ได้"}
            </strong>
            {zone && (extent || places.length) ? <small>พื้นที่สีส้มบนแผนที่</small> : null}
          </p>
          <div className={styles.verdictSteps}>
            <span>เมื่อไปถึง</span>
            <ol>
              <li>{extent ? "เดินดูหลายจุดทั่วแปลง ว่าต้นเปลี่ยนไปอย่างไร" : "ดูว่าต้นตรงจุดนั้นต่างจากส่วนอื่นของแปลงอย่างไร"}</li>
              <li>ถ่ายรูปไว้ เพื่อเทียบกับภาพรอบหน้า</li>
            </ol>
          </div>
        </>
      ) : null}
      {attention === "attention" || attention === "visited"
        // The pressed button goes away once saved, so focus moves to the new answer.
        ? visitControl?.(() => titleRef.current?.focus({ preventScroll: true }))
        : null}
    </section>
  );
}

export default function FarmDetailPage() {
  const params = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [satelliteTerminalAuth, setSatelliteTerminalAuth] = useState(false);
  const [fieldSearch, setFieldSearch] = useState("");
  const [browsingFieldList, setBrowsingFieldList] = useState(false);
  // A ref, not state: a render after an expired session clears its queries would bring the farm back.
  const creditsHostRef = useRef<HTMLDivElement | null>(null);
  const mapPaneRef = useRef<HTMLElement>(null);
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
  const evidenceFieldCount = useMemo(
    () => (inspectionOverview.data ?? []).filter((item) => item.status !== "NO_ANALYSIS").length,
    [inspectionOverview.data]
  );
  const selectedField = fields.isSuccess
    ? fields.data.find((field) => field.id === selectedFieldId) ?? null
    : null;
  const selectedInspection = selectedField ? inspectionByField.get(selectedField.id) : undefined;
  const selectedZone = selectedField ? changeZones.zones.find((zone) => zone.fieldId === selectedField.id) : undefined;
  // Fields never requested (no observation pair, or past the request cap) have no zone to wait for.
  const selectedZoneState: ZoneState = selectedField ? changeZones.states[selectedField.id] ?? "missing" : "missing";
  const selectedComparisonHref = selectedInspection?.latest_observation_id && selectedInspection.previous_observation_id
    && (selectedInspection.status === "MEASURED" || selectedInspection.status === "NEEDS_INSPECTION")
    ? `/fields/${selectedField?.id}/compare?before=${selectedInspection.previous_observation_id}&after=${selectedInspection.latest_observation_id}`
    : null;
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
  const latestIsDemo = latestIsDemoSource
    && satelliteLatest.data?.status === "available"
    && selectedInspection?.latest_acquired_at
    && Date.parse(satelliteLatest.data.acquisition.acquired_at) === Date.parse(selectedInspection.latest_acquired_at);
  const terminalAuth = satelliteTerminalAuth || [identity.error, farm.error, fields.error, permission.error, satelliteLatest.error, inspectionOverview.error, ...changeZones.errors].some(isTerminalAuthError);
  const selectField = (fieldId: string) => {
    if (fieldSearch.trim() && !visibleFields.some((field) => field.id === fieldId)) setFieldSearch("");
    setBrowsingFieldList(false);
    setSelectedFieldId(fieldId);
    if (window.matchMedia("(max-width: 720px)").matches) {
      // Wait for the selected map and bottom sheet to reach their new sizes.
      window.requestAnimationFrame(() => {
        mapPaneRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
      });
    }
  };
  const handleSatelliteTerminalAuth = useCallback(() => setSatelliteTerminalAuth(true), []);
  // Today's imagery names one field: the first to visit, or the farm's only field when it is measured.
  const todayFieldId = priorityFieldIds[0]
    ?? (fields.data?.length === 1 && inspectionByField.get(fields.data[0].id)?.status === "MEASURED" ? fields.data[0].id : null);
  const todayItem = todayFieldId ? inspectionByField.get(todayFieldId) : undefined;
  const todayField = todayFieldId ? fields.data?.find((field) => field.id === todayFieldId) : undefined;
  const today = useMemo((): { tone: TodayTone; headline: string; body: string; focusFieldId: string | null } => {
    if (priorityFieldIds.length && todayField) {
      const zone = changeZones.zones.find((item) => item.fieldId === todayField.id);
      const areaRai = zone?.areaRai ?? todayItem?.changed_area_rai ?? null;
      const extent = wholeFieldExtent(areaRai, todayField.area_rai);
      const places = zone && !extent ? zonePlacement(todayField.geometry, zone.geometry) : [];
      const where = places.length
        ? ` ตรง${places.map((place) => place === "กลางแปลง" ? place : `${place}ของแปลง`).join(" และ ")}`
        : "";
      const more = priorityFieldIds.length > 1 ? ` · และอีก ${priorityFieldIds.length - 1} แปลงที่ควรไปดู` : "";
      return {
        tone: "attention",
        headline: `${todayField.name} ควรไปดูก่อน`,
        body: `${extent ? `พืชเขียวน้อยลงกว่าครั้งก่อน${extent}` : "พืชบางส่วนเขียวน้อยลงกว่าครั้งก่อน"}${areaRai === null ? "" : ` ${friendlyRai(areaRai)}`}${where}${more}`,
        focusFieldId: todayField.id
      };
    }
    // "Nothing to visit" is only true when every field has a usable comparison (ADR-0010):
    // a field that cannot be assessed yet never counts as fine.
    const total = fields.data?.length ?? 0;
    const measured = (fields.data ?? []).filter((field) => inspectionByField.get(field.id)?.status === "MEASURED").length;
    const visited = Object.values(attentionByFieldId).filter((value) => value === "visited").length;
    if (visited > 0 && measured + visited === total) {
      return {
        tone: "visited",
        headline: "ไปดูครบแล้ว",
        body: "รอภาพดาวเทียมรอบใหม่",
        focusFieldId: null
      };
    }
    if (total > 0 && measured === total) {
      return {
        tone: "clear",
        headline: "ยังไม่มีแปลงที่ต้องไปดู",
        body: "เทียบกับภาพครั้งก่อนแล้ว ไม่มีแปลงที่เขียวน้อยลงจนต้องไปดู",
        focusFieldId: null
      };
    }
    if (evidenceFieldCount) {
      return {
        tone: "unsure",
        headline: "ยังบอกไม่ได้ทุกแปลง",
        body: visited
          ? `ไปดูแล้ว ${visited} แปลง · อีก ${total - measured - visited} แปลงยังเทียบไม่ได้`
          : measured
          ? `เทียบได้ ${measured} แปลง ไม่มีแปลงที่ต้องไปดู · อีก ${total - measured} แปลงยังเทียบไม่ได้`
          : "ภาพที่มียังเทียบกันไม่ได้ จึงยังบอกไม่ได้ว่าควรไปดูแปลงไหน",
        focusFieldId: null
      };
    }
    return {
      tone: "none",
      headline: "ยังไม่มีผลวัดสำหรับจัดลำดับ",
      body: "เมื่อมีภาพดาวเทียมสองครั้งที่ใช้เทียบได้ จะบอกว่าแปลงไหนควรไปดู",
      focusFieldId: null
    };
  }, [attentionByFieldId, changeZones.zones, evidenceFieldCount, fields.data, inspectionByField, priorityFieldIds.length, todayField, todayItem]);
  const todayImagery = useMemo((): TodayImagery | null => {
    if (!todayField || !todayItem) return null;
    if (todayItem.status !== "NEEDS_INSPECTION" && todayItem.status !== "MEASURED") return null;
    const { previous_observation_id: before, latest_observation_id: after } = todayItem;
    const { previous_acquired_at: beforeAt, latest_acquired_at: afterAt } = todayItem;
    if (!before || !after || !beforeAt || !afterAt) return null;
    const beforePhoto = archivedPhoto(todayField.geometry, beforeAt);
    const afterPhoto = archivedPhoto(todayField.geometry, afterAt);
    return {
      archive: beforePhoto && afterPhoto ? { before: beforePhoto, after: afterPhoto } : undefined,
      fieldId: todayField.id,
      fieldName: todayField.name,
      geometry: todayField.geometry,
      before: { observationId: before, acquiredAt: beforeAt },
      after: { observationId: after, acquiredAt: afterAt }
    };
  }, [todayField, todayItem]);

  useEffect(() => {
    setSelectedFieldId(null);
    setSatelliteTerminalAuth(false);
    setFieldSearch("");
    setBrowsingFieldList(false);
  }, [params.id]);

  useEffect(() => {
    const overviewSettled = inspectionOverview.isSuccess || inspectionOverview.isError;
    if (
      queryClient.getQueryData<boolean>(DEFAULT_SELECTION_KEY)
      || !fields.isSuccess
      || !fields.data.length
      || !overviewSettled
      || fieldSearch.trim()
    ) return;
    if (window.matchMedia("(max-width: 960px)").matches) return;
    queryClient.setQueryData(DEFAULT_SELECTION_KEY, true);
    setSelectedFieldId((current) => current ?? (
      inspectionOverview.isSuccess
        ? orderedFields[0]?.id ?? fields.data[0].id
        : fields.data[0].id
    ));
  }, [
    fieldSearch,
    fields.data,
    fields.isSuccess,
    inspectionOverview.isError,
    inspectionOverview.isSuccess,
    orderedFields,
    queryClient
  ]);

  useEffect(() => {
    if (selectedFieldId && !fields.isSuccess) {
      setSelectedFieldId(null);
      return;
    }
    if (selectedFieldId && !fields.data?.some((field) => field.id === selectedFieldId)) {
      setSelectedFieldId(null);
    }
  }, [fields.data, fields.isSuccess, selectedFieldId]);

  useEffect(() => {
    if (selectedFieldId && fieldSearch.trim() && !visibleFields.some((field) => field.id === selectedFieldId)) {
      setSelectedFieldId(null);
    }
  }, [fieldSearch, selectedFieldId, visibleFields]);

  const observeSearchKeyboard = useCallback((input: HTMLInputElement | null) => {
    const rail = input?.closest("aside");
    const viewport = window.visualViewport;
    if (!input || !rail || !viewport) return;

    // Keep the page scrollable past the keyboard when filtering shortens the list.
    const updateKeyboardSpace = () => {
      const editing = document.activeElement === input && window.matchMedia("(max-width: 720px)").matches;
      const inset = editing && viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height) : 0;
      if (inset > 0) rail.style.setProperty("--field-search-keyboard-inset", `${inset}px`);
      else rail.style.removeProperty("--field-search-keyboard-inset");
    };
    input.addEventListener("focus", updateKeyboardSpace);
    viewport.addEventListener("resize", updateKeyboardSpace);
    return () => {
      input.removeEventListener("focus", updateKeyboardSpace);
      viewport.removeEventListener("resize", updateKeyboardSpace);
      rail.style.removeProperty("--field-search-keyboard-inset");
    };
  }, []);

  useEffect(() => {
    if (!selectedFieldId || window.matchMedia("(max-width: 720px)").matches) return;
    fieldRowRefs.current[selectedFieldId]?.scrollIntoView({ block: "nearest" });
  }, [selectedFieldId, visibleFields]);

  useEffect(() => {
    if (!terminalAuth) return;
    void queryClient.cancelQueries({
      predicate: (query) => TENANT_QUERY_ROOTS.has(String(query.queryKey[0]))
    });
    queryClient.removeQueries({
      predicate: (query) => TENANT_QUERY_ROOTS.has(String(query.queryKey[0]))
    });
  }, [queryClient, terminalAuth]);

  return (
    <MapWorkspaceShell accountLabel={null}>
      {identity.isPending || identity.isFetching ? (
        <CenteredState label="กำลังตรวจสอบบัญชี…" />
      ) : null}
      {terminalAuth ? (
        <CenteredState
          title="เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"
          label="ระบบซ่อนข้อมูลพื้นที่ทำงานไว้จนกว่าจะเข้าสู่ระบบใหม่"
          href="/login"
          action="ไปหน้าเข้าสู่ระบบ"
        />
      ) : null}
      {!terminalAuth && identity.isError ? (
        <CenteredState
          title="ตรวจสอบบัญชีไม่สำเร็จ"
          label="ยังไม่สามารถเปิดพื้นที่ทำงานได้ กรุณาลองใหม่อีกครั้ง"
          href="/login"
          action="กลับไปเข้าสู่ระบบ"
        />
      ) : null}
      {!terminalAuth && identitySettled && farm.isPending ? (
        <CenteredState label="กำลังเปิดแผนที่แปลง..." />
      ) : null}
      {!terminalAuth && identitySettled && farm.isError ? (
        <CenteredState
          title="ไม่พบแปลงหรือคุณไม่มีสิทธิ์เข้าถึง"
          label="เปิดจากรายการแปลงที่บัญชีนี้เข้าถึงได้ เพื่อรักษาบริบทพื้นที่ทำงาน"
          href="/farms"
          action="กลับไปรายการแปลง"
        />
      ) : null}
      {!terminalAuth && identitySettled && farm.isSuccess ? (
        <div className={styles.workspace} data-has-inspector={selectedField ? "true" : "false"} data-browsing-field-list={browsingFieldList || undefined}>
          <aside className={`${styles.rail} ${styles.scrollPane}`} aria-label="แปลงทั้งหมด">
            <h1 className={styles.farmTitle}>{farm.data.name}</h1>
            <p className={styles.meta}>
              {fieldSearch.trim()
                ? `ค้นหาแปลง · ${visibleFields.length} จาก ${fields.data?.length ?? 0} แปลง`
                : `${fields.data?.length ?? 0} แปลง`}
            </p>
            {inspectionOverview.isSuccess && fields.data?.length ? (
              <TodayCard
                tone={today.tone}
                headline={today.headline}
                body={today.body}
                focusFieldId={today.focusFieldId}
                imagery={todayImagery}
                onFocusField={selectField}
                onTerminalAuth={handleSatelliteTerminalAuth}
              />
            ) : null}
            {fields.data?.length ? (
              <label className={styles.searchLabel}>
                <span>ค้นหาแปลง</span>
                <input
                  ref={observeSearchKeyboard}
                  className={styles.fieldSearch}
                  type="search"
                  value={fieldSearch}
                  onFocus={() => setBrowsingFieldList(true)}
                  onChange={(event) => setFieldSearch(event.target.value)}
                  placeholder="ค้นหาแปลง..."
                />
              </label>
            ) : null}
            <div className={styles.rule} />
            {fields.isPending ? <p className={styles.meta}>กำลังโหลดแปลงที่บันทึกไว้...</p> : null}
            {fields.isError ? <p className={styles.meta}>โหลดข้อมูลแปลงไม่สำเร็จ กรุณาลองใหม่ภายหลัง</p> : null}
            {permission.isError ? (
              <p className={styles.meta} role="alert">
                ตรวจสอบสิทธิ์การจัดการไม่สำเร็จ ระบบจึงซ่อนปุ่มเพิ่มแปลง
              </p>
            ) : null}
            {fields.isSuccess && (inspectionOverview.isPending || inspectionOverview.isFetching) ? (
              <p className={styles.meta} role="status">กำลังอ่านหลักฐานที่บันทึกไว้เพื่อจัดลำดับการตรวจ…</p>
            ) : null}
            {inspectionOverview.isError && !isTerminalAuthError(inspectionOverview.error) ? (
              <p className={styles.meta} role="alert">
                โหลดสถานะพื้นที่ควรตรวจไม่สำเร็จ แผนที่และขอบเขตแปลงยังใช้งานได้ตามปกติ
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
                        <span className={styles.fieldState}>{fieldRai(field.area_rai)}</span>
                        <span
                          className={styles.fieldEvidence}
                          data-inspection-status={evidence?.status ?? "LOADING"}
                          data-attention={attentionByFieldId[field.id] ?? "pending"}
                        >
                          {fieldAttentionLabel(evidence)}
                        </span>
                      </button>
                      <Link
                        href={`/fields/${field.id}`}
                        aria-label={`เปิดพื้นที่ทำงานของ ${field.name}`}
                        className={styles.fieldOpenLink}
                      >
                        <span aria-hidden="true">→</span>
                      </Link>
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
                href={`/farms/${farm.data.id}/fields/new`}
                aria-label={fields.data?.length ? "เพิ่มแปลง" : "เพิ่มแปลงแรก"}
                className={styles.railAddLink}
              >
                {fields.data?.length ? "+ เพิ่มแปลง" : "+ เพิ่มแปลงแรก"}
              </Link>
            ) : null}
            <Link href="/farms" className={styles.railBackLink}>← กลับรายการแปลง</Link>
            <label className={styles.opaqueOption} key={farm.data.id}>
              <input type="checkbox" /> ใช้พื้นทึบ
            </label>
            <MapCreditsDetails hostRef={creditsHostRef} />
          </aside>

          <section ref={mapPaneRef} className={styles.mapPane} aria-label="แผนที่แปลง">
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
                  fields.data?.length
                    ? undefined
                    : permission.canManage
                      ? "เริ่มจาก “+ เพิ่มแปลง” ในแถบซ้าย"
                      : "เมื่อมีขอบเขตแปลงที่เข้าถึงได้ จะแสดงบนแผนที่"
                }
              />
            )}
          </section>

          {selectedField ? (
            <aside
              className={`${styles.inspector} ${styles.scrollPane}`}
              aria-label="รายละเอียดแปลงที่เลือก"
              aria-live="polite"
              data-inspector-field-id={selectedField.id}
            >
              <button
                type="button"
                className={styles.inspectorClose}
                aria-label="ปิดรายละเอียดแปลง"
                onClick={() => setSelectedFieldId(null)}
              >
                <span aria-hidden="true">×</span>
              </button>
              <p className={styles.eyebrow}>แปลงที่เลือก</p>
              <h2 className={styles.title}>{selectedField.name}</h2>
              <p className={styles.meta}>{farm.data.name} · {fieldRai(selectedField.area_rai)}</p>
              {inspectionOverview.isError ? (
                <section className={styles.verdict} data-attention="error" aria-label="สรุปแปลงนี้">
                  <h3>ยังโหลดผลไม่ได้</h3>
                  <p>ลองเปิดหน้านี้ใหม่อีกครั้ง หรือกดดูรายละเอียดแปลงด้านล่าง</p>
                </section>
              ) : !inspectionOverview.isSuccess ? (
                <section className={styles.verdict} data-attention="pending" aria-label="สรุปแปลงนี้">
                  <h3>กำลังอ่านผล…</h3>
                </section>
              ) : (
                <FieldVerdict
                  attention={attentionByFieldId[selectedField.id] ?? "pending"}
                  item={selectedInspection}
                  field={selectedField}
                  zone={selectedZone}
                  zoneState={selectedZoneState}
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
              <Link
                href={selectedComparisonHref ?? `/fields/${selectedField.id}`}
                className={styles.inspectorAction}
              >
                {selectedComparisonHref ? "ดูภาพก่อน–หลัง" : "ดูรายละเอียดแปลง"} <span aria-hidden="true">→</span>
              </Link>
              <p className={styles.plainNote}>
                ดาวเทียมเห็นแค่ว่าพืชเขียวแค่ไหน ไม่รู้สาเหตุ ต้องไปดูที่แปลงเอง
              </p>
              {/* Numbers, dates and imagery stay one tap away for people who want them. */}
              <details
                className={styles.moreDetails}
                data-more-details
                key={selectedField.id}
                // Demo imagery is never folded away: its demo label must stay in view.
                open={latestIsDemoSource || undefined}
              >
                <summary>ดูรายละเอียดเพิ่ม</summary>
                {matchesMaeHiaWindow(selectedField.geometry) && (
                  <details className={styles.archivedEvidence}>
                    <summary>ดูภาพ Sentinel-2 สองวันจากพื้นที่นี้</summary>
                    <MaeHiaEvidence />
                  </details>
                )}
                <section
                  className={styles.inspectionSummary}
                  data-inspection-status={selectedInspection?.status ?? (inspectionOverview.isError ? "ERROR" : "LOADING")}
                  aria-label="แนวโน้มล่าสุด"
                >
                  <p className={styles.eyebrow}>{latestIsDemo ? "แนวโน้มล่าสุด · ผลวัดล่าสุดเป็นข้อมูลสาธิต" : "แนวโน้มล่าสุด · ตัวเลขที่ใช้ตัดสิน"}</p>
                  <strong>
                    {inspectionOverview.isError && !isTerminalAuthError(inspectionOverview.error)
                      ? "ยังอ่านหลักฐานรวมไม่ได้"
                      : inspectionTitle(selectedInspection)}
                  </strong>
                  <p>
                    {inspectionOverview.isError && !isTerminalAuthError(inspectionOverview.error)
                      ? "เปิดพื้นที่ทำงานของแปลงเพื่อดูหลักฐานรายแปลงได้ตามปกติ"
                      : inspectionDetail(selectedInspection)}
                  </p>
                </section>
                {!latestIsDemo && !inspectionOverview.isError ? <>
                  <NdviGuidanceNote guidance={selectedInspection?.change_guidance ?? undefined} heading="ควรทำ" actionsOnly />
                  <NdviGuidanceNote guidance={selectedInspection?.level_guidance ?? undefined} heading="ค่า NDVI ล่าสุด" showCaution={false} />
                </> : null}
                <dl className={styles.metricList}>
                  <div className={styles.metricRow}>
                    <dt>ขนาดแปลง</dt>
                    <dd>
                      {selectedField.area_rai} ไร่ <small>{selectedField.area_sqm} ตร.ม.</small>
                    </dd>
                  </div>
                  {selectedField.status === "active" ? null : (
                    <div className={styles.metricRow}>
                      <dt>ขอบเขต</dt>
                      <dd>ไม่พร้อมใช้งาน</dd>
                    </div>
                  )}
                </dl>
                <SatelliteStatusCard
                  className={styles.satelliteEvidence}
                  fieldId={selectedField.id}
                  identityId={identity.data.id}
                  onTerminalAuth={handleSatelliteTerminalAuth}
                />
              </details>
            </aside>
          ) : null}
        </div>
      ) : null}
    </MapWorkspaceShell>
  );
}

function CenteredState({
  title,
  label,
  href,
  action
}: {
  title?: string;
  label: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className={styles.emptySurface}>
      <section className={styles.emptyCard} role={title ? "alert" : "status"}>
        {title ? <h1 className={styles.title}>{title}</h1> : null}
        <p className={styles.meta}>{label}</p>
        {href ? <Link href={href} className={buttonClassName({ className: "mt-5" })}>{action ?? "กลับไป"}</Link> : null}
      </section>
    </div>
  );
}
