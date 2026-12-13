"use client";

import maplibregl, {
  LngLatBounds,
  type ExpressionSpecification,
  type IControl,
  type Map,
  type StyleSpecification
} from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { FieldAttention } from "../lib/fieldAttention";
import type { FieldBoundary, GeoJsonMultiPolygon } from "../lib/types";

/** Server-measured area inside a field where NDVI fell by at least the change threshold. */
export type ChangeZone = { fieldId: string; geometry: GeoJsonMultiPolygon; areaRai: number | null };
import styles from "./map-workspace.module.css";

const DEFAULT_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const ATTENTION_COLORS: Record<FieldAttention, string> = {
  attention: "#c0612b",
  clear: "#3f7d4e",
  insufficient: "#8a978c",
  awaiting: "#8a978c",
  pending: "#8a978c"
};
const FALLBACK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const EMPTY_CHANGE_ZONES: ChangeZone[] = [];

export function FarmOverviewMap({
  fields,
  selectedFieldId,
  onSelect,
  ariaLabel = "Field map",
  visibleFieldIds = null,
  fieldAttention,
  changeZones = EMPTY_CHANGE_ZONES,
  contextLabel,
  contextDetail,
  emptyMessage,
  emptyDetail
}: {
  fields: FieldBoundary[];
  selectedFieldId: string | null;
  onSelect?: (fieldId: string) => void;
  ariaLabel?: string;
  visibleFieldIds?: string[] | null;
  fieldAttention?: Record<string, FieldAttention>;
  changeZones?: ChangeZone[];
  contextLabel?: string;
  contextDetail?: string;
  emptyMessage?: string;
  emptyDetail?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const onSelectRef = useRef(onSelect);
  const fieldsRef = useRef(fields);
  const selectedFieldIdRef = useRef(selectedFieldId);
  const visibleFieldIdsRef = useRef(visibleFieldIds);
  const fieldAttentionRef = useRef(fieldAttention);
  const changeZonesRef = useRef(changeZones);
  const fallbackStyleUsedRef = useRef(false);
  const cameraFitKeyRef = useRef<string | null>(null);
  const cameraTargetRef = useRef(selectedFieldId);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [fallbackStyleUsed, setFallbackStyleUsed] = useState(false);
  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL ?? DEFAULT_STYLE_URL;
  const selected = fields.find((field) => field.id === selectedFieldId) ?? null;
  const priorityFieldCount = fields.filter((field) => fieldAttention?.[field.id] === "attention").length;
  const selectedIsPriority = selected ? fieldAttention?.[selected.id] === "attention" : false;
  const legendShown = Boolean(fieldAttention && fields.length);
  const contextShown = Boolean(contextLabel);
  const selectedVertexCount = selected
    ? Math.max(0, (selected.geometry.coordinates[0]?.length ?? 1) - 1)
    : 0;

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  fieldsRef.current = fields;
  selectedFieldIdRef.current = selectedFieldId;
  visibleFieldIdsRef.current = visibleFieldIds;
  fieldAttentionRef.current = fieldAttention;
  changeZonesRef.current = changeZones;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    fallbackStyleUsedRef.current = false;
    cameraFitKeyRef.current = null;
    setLoaded(false);
    setError(false);
    setFallbackStyleUsed(false);
    const firstPoint = fields[0]?.geometry.coordinates[0]?.[0];
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: firstPoint ? [firstPoint[0], firstPoint[1]] : [100.5232, 13.7367],
      zoom: firstPoint ? 14 : 5.4,
      attributionControl: { compact: true }
    });
    map.addControl(new FieldWorkspaceControl(() => {
      cameraTargetRef.current = null;
      fitFields(map, fieldsRef.current, null);
    }), "top-right");
    map.on("load", () => {
      map.resize();
      quietBasemap(map);
      if (!map.getSource("farm-fields") || !map.getLayer("farm-fields-fill")) {
        installFieldLayers(
          map,
          fieldsRef.current,
          selectedFieldIdRef.current,
          visibleFieldIdsRef.current,
          fieldAttentionRef.current,
          changeZonesRef.current
        );
      }
      setError(fallbackStyleUsedRef.current);
      setLoaded(true);
      const cameraKey = fieldCameraKey(fieldsRef.current, selectedFieldIdRef.current);
      if (cameraFitKeyRef.current !== cameraKey) {
        cameraTargetRef.current = selectedFieldIdRef.current;
        fitFields(map, fieldsRef.current, cameraTargetRef.current);
        cameraFitKeyRef.current = cameraKey;
      }
      markMapSynchronized(containerRef.current, map, selectedFieldIdRef.current);
    });
    map.on("click", "farm-fields-fill", (event) => {
      const id = event.features?.[0]?.properties?.id;
      if (typeof id === "string") onSelectRef.current?.(id);
    });
    map.on("mouseenter", "farm-fields-fill", () => {
      map.getCanvas().style.cursor = onSelectRef.current ? "pointer" : "";
    });
    map.on("mouseleave", "farm-fields-fill", () => {
      map.getCanvas().style.cursor = "";
    });
    map.on("error", () => {
      if (!map.getStyle()) {
        setError(true);
        if (!fallbackStyleUsedRef.current) {
          fallbackStyleUsedRef.current = true;
          setFallbackStyleUsed(true);
          cameraFitKeyRef.current = null;
          try {
            map.setStyle(FALLBACK_STYLE, { diff: false });
          } catch {
            // Keep the recoverable warning visible when the style cannot be replaced.
          }
        }
      }
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      fallbackStyleUsedRef.current = false;
      cameraFitKeyRef.current = null;
    };
  }, [styleUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (
      !map ||
      !map.getSource("farm-fields") ||
      !map.getLayer("farm-fields-fill") ||
      !map.getLayer("farm-fields-line")
    ) return;
    updateFieldSource(map, fields, visibleFieldIds, fieldAttention, changeZones);
    setSelectedPaint(map, selectedFieldId);
    map.resize();
    markMapSynchronized(containerRef.current, map, selectedFieldId);
  }, [changeZones, fields, fieldAttention, selectedFieldId, visibleFieldIds]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("farm-fields")) return;
    const cameraKey = fieldCameraKey(fields, selectedFieldId);
    if (cameraFitKeyRef.current === cameraKey) return;
    const frame = window.requestAnimationFrame(() => {
      if (mapRef.current !== map || cameraFitKeyRef.current === cameraKey) return;
      cameraTargetRef.current = selectedFieldId;
      fitFields(map, fields, selectedFieldId);
      cameraFitKeyRef.current = cameraKey;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fields, selectedFieldId]);

  useEffect(() => {
    const map = mapRef.current;
    const viewport = viewportRef.current;
    if (!map || !viewport) return;
    const inspector = viewport.closest(`.${styles.workspace}`)?.querySelector(`.${styles.inspector}`);
    let frame = 0;
    const scheduleFit = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        map.resize();
        if (map.getSource("farm-fields")) fitFields(map, fieldsRef.current, cameraTargetRef.current);
      });
    };
    // A mobile scroll changes how much map is above the fixed sheet, without resizing it.
    const onScroll = () => {
      if (inspector && window.matchMedia("(max-width: 720px)").matches) scheduleFit();
    };
    const observer = new ResizeObserver(scheduleFit);
    observer.observe(map.getContainer());
    observer.observe(viewport);
    if (inspector) observer.observe(inspector);
    // Overlays change the clear area for the camera when they appear, wrap, or hide.
    viewport.querySelectorAll(`.${styles.mapContext}, .${styles.mapLegend}`).forEach((overlay) => observer.observe(overlay));
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.cancelAnimationFrame(frame);
    };
  }, [contextShown, legendShown, selectedFieldId, styleUrl]);

  return (
    <>
      <div
        ref={containerRef}
        className={styles.mapCanvas}
        aria-label={ariaLabel}
        data-field-count={fields.length}
        data-selected-field-id={selectedFieldId ?? undefined}
        data-map-fit-mode={selectedFieldId ? "selected" : "overview"}
        data-style-fallback={fallbackStyleUsed ? "true" : undefined}
        data-vertex-count={selectedVertexCount}
        data-visible-field-count={visibleFieldIds?.length ?? fields.length}
        data-priority-field-count={priorityFieldCount}
        data-change-zone-count={changeZones.length}
        data-selected-field-priority={selected ? String(selectedIsPriority) : undefined}
      />
      <div ref={viewportRef} className={styles.mapViewport}>
        <div className={styles.mapOverlayStack}>
          {contextLabel ? (
            <div className={styles.mapContext} aria-label="บริบทพื้นที่บนแผนที่">
              <strong>{contextLabel}</strong>
              {contextDetail ? <span>{contextDetail}</span> : null}
            </div>
          ) : null}
          {legendShown ? (
            <ul className={styles.mapLegend} aria-label="ความหมายของสีขอบแปลง">
              {changeZones.length ? <li data-attention="zone">จุดที่ความเขียวลดลง</li> : null}
              <li data-attention="attention">ควรไปดู</li>
              <li data-attention="clear">ยังไม่ต้องไปดู</li>
              <li data-attention="insufficient">ข้อมูลยังไม่พอ / รอข้อมูล</li>
            </ul>
          ) : null}
        </div>
        {loaded && !error && fields.length === 0 && emptyMessage ? (
          <div className={styles.mapEmpty} role="status">
            <strong>{emptyMessage}</strong>
            {emptyDetail ? <span>{emptyDetail}</span> : null}
          </div>
        ) : null}
        {!loaded && !error ? <div className={styles.loading} role="status">กำลังโหลดแผนที่...</div> : null}
        {error ? (
          <div className={`${styles.notice} ${fallbackStyleUsed ? styles.noticeCompact : ""}`} role="alert">
            <h2>โหลดแผนที่พื้นฐานไม่สำเร็จ</h2>
            <p>ข้อมูลแปลงยังอยู่ครบ กรุณาตรวจสอบการเชื่อมต่อแผนที่แล้วลองใหม่</p>
          </div>
        ) : null}
      </div>
    </>
  );
}

function markMapSynchronized(
  container: HTMLDivElement | null,
  map: Map,
  selectedFieldId: string | null
) {
  if (!container) return;
  container.dataset.mapLayersReady = map.getLayer("farm-fields-fill") ? "true" : "false";
  container.dataset.changeZoneLayer = map.getLayer("farm-change-zones-fill") ? "true" : "false";
  container.dataset.mapSyncedFieldId = selectedFieldId ?? "";
}

class FieldWorkspaceControl implements IControl {
  private container: HTMLElement | null = null;
  private labelsVisible = true;

  constructor(private readonly onFitAll: () => void) {}

  onAdd(map: Map): HTMLElement {
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl agri-map-controls";
    const labelsButton = this.addButton("สลับชื่อแปลงบนแผนที่", "◇", () => this.toggleLabels(map));
    labelsButton.setAttribute("aria-pressed", "true");
    this.addButton("ปรับมุมมองให้เห็นแปลงทั้งหมด", "⌾", this.onFitAll);
    this.addButton("ขยายแผนที่", "+", () => map.zoomIn());
    this.addButton("ย่อแผนที่", "−", () => map.zoomOut());
    return this.container;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = null;
  }

  private addButton(label: string, glyph: string, onClick: () => void): HTMLButtonElement {
    if (!this.container) throw new Error("Map controls are not mounted");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.textContent = glyph;
    button.addEventListener("click", onClick);
    this.container.append(button);
    return button;
  }

  private toggleLabels(map: Map): void {
    this.labelsVisible = !this.labelsVisible;
    if (map.getLayer("farm-fields-labels")) {
      map.setLayoutProperty("farm-fields-labels", "visibility", this.labelsVisible ? "visible" : "none");
    }
    // Zone labels keep their "go here" note but drop the field name with the other names.
    map.getContainer().dataset.fieldNames = this.labelsVisible ? "shown" : "hidden";
    if (map.getLayer("farm-change-zones-labels")) {
      map.setLayoutProperty("farm-change-zones-labels", "text-field", zoneLabelField(map));
    }
    const button = this.container?.querySelector<HTMLButtonElement>("button");
    button?.setAttribute("aria-pressed", String(this.labelsVisible));
    button?.setAttribute("aria-label", this.labelsVisible ? "ซ่อนชื่อแปลงบนแผนที่" : "แสดงชื่อแปลงบนแผนที่");
  }
}

/** Hide shop, hotel and other point-of-interest labels so field outlines carry the map. */
function quietBasemap(map: Map) {
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type === "symbol" && "source-layer" in layer && layer["source-layer"] === "poi") {
      map.setLayoutProperty(layer.id, "visibility", "none");
    }
  }
}

function zoneAnnotation(zone: ChangeZone) {
  return zone.areaRai === null ? "ไปดูตรงนี้" : `ไปดูตรงนี้ · ${zone.areaRai.toFixed(2)} ไร่`;
}

/** Zone label text that follows the map's show/hide field-names control. */
function zoneLabelField(map: Map): ExpressionSpecification {
  return ["get", map.getContainer().dataset.fieldNames === "hidden" ? "annotation" : "label"];
}

function zoneCollection(zones: ChangeZone[], fields: FieldBoundary[], visibleFieldIds: string[] | null) {
  const visible = visibleFieldIds ? new Set(visibleFieldIds) : null;
  const names = new globalThis.Map(fields.map((field) => [field.id, field.name]));
  return {
    type: "FeatureCollection" as const,
    features: zones.map((zone) => ({
      type: "Feature" as const,
      properties: {
        fieldId: zone.fieldId,
        // Carries the field name too: the plain name label is hidden for zoned fields so the two never collide.
        annotation: zoneAnnotation(zone),
        label: [names.get(zone.fieldId), zoneAnnotation(zone)].filter(Boolean).join("\n"),
        dimmed: visible ? !visible.has(zone.fieldId) : false
      },
      geometry: zone.geometry
    }))
  };
}

function fieldCollection(
  fields: FieldBoundary[],
  visibleFieldIds: string[] | null,
  fieldAttention: Record<string, FieldAttention> | undefined,
  changeZones: ChangeZone[]
) {
  const visible = visibleFieldIds ? new Set(visibleFieldIds) : null;
  const zoned = new Set(changeZones.map((zone) => zone.fieldId));
  return {
    type: "FeatureCollection" as const,
    features: fields.map((field) => ({
      type: "Feature" as const,
      properties: {
        id: field.id,
        name: field.name,
        priority: fieldAttention?.[field.id] === "attention",
        attention: fieldAttention?.[field.id] ?? "pending",
        hasZone: zoned.has(field.id),
        dimmed: visible ? !visible.has(field.id) : false
      },
      geometry: field.geometry
    }))
  };
}

function installFieldLayers(
  map: Map,
  fields: FieldBoundary[],
  selectedFieldId: string | null,
  visibleFieldIds: string[] | null,
  fieldAttention: Record<string, FieldAttention> | undefined,
  changeZones: ChangeZone[]
) {
  map.addSource("farm-fields", {
    type: "geojson",
    data: fieldCollection(fields, visibleFieldIds, fieldAttention, changeZones)
  });
  map.addSource("farm-change-zones", {
    type: "geojson",
    data: zoneCollection(changeZones, fields, visibleFieldIds)
  });
  map.addLayer({
    id: "farm-fields-fill",
    type: "fill",
    source: "farm-fields",
    paint: {
      "fill-color": fieldColorExpression(selectedFieldId),
      "fill-opacity": fieldFillOpacityExpression(selectedFieldId)
    }
  });
  map.addLayer({
    id: "farm-change-zones-fill",
    type: "fill",
    source: "farm-change-zones",
    paint: {
      "fill-color": ATTENTION_COLORS.attention,
      "fill-opacity": ["case", ["get", "dimmed"], 0.08, 0.5]
    }
  });
  map.addLayer({
    id: "farm-change-zones-line",
    type: "line",
    source: "farm-change-zones",
    paint: {
      "line-color": "#8f3d12",
      "line-width": 1.6,
      "line-opacity": ["case", ["get", "dimmed"], 0.2, 0.95]
    }
  });
  map.addLayer({
    id: "farm-fields-attention-halo",
    type: "line",
    source: "farm-fields",
    filter: priorityExpression(),
    paint: {
      "line-color": ATTENTION_COLORS.attention,
      "line-width": 7,
      "line-opacity": ["case", ["get", "dimmed"], 0.08, 0.32],
      "line-blur": 1.5
    }
  });
  map.addLayer({
    id: "farm-fields-selected-outline",
    type: "line",
    source: "farm-fields",
    paint: {
      "line-color": "#202a24",
      "line-width": selectedOutlineWidthExpression(selectedFieldId),
      "line-opacity": selectedOutlineOpacityExpression(selectedFieldId),
      "line-blur": 0.35
    }
  });
  map.addLayer({
    id: "farm-fields-line",
    type: "line",
    source: "farm-fields",
    paint: {
      "line-color": fieldLineColorExpression(selectedFieldId),
      "line-width": fieldLineWidthExpression(selectedFieldId),
      "line-opacity": fieldLineOpacityExpression(selectedFieldId)
    }
  });
  if (map.getStyle().glyphs) {
    try {
      map.addLayer({
        id: "farm-fields-labels",
        type: "symbol",
        source: "farm-fields",
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 13,
          "text-allow-overlap": true,
          "text-ignore-placement": true
        },
        paint: {
          "text-color": ["case", ["==", ["get", "id"], selectedFieldId ?? ""], "#202a24", "#5f6b63"],
          "text-halo-color": "#dde3d5",
          "text-halo-width": 1,
          "text-opacity": fieldLabelOpacityExpression(selectedFieldId)
        }
      });
      map.addLayer({
        id: "farm-change-zones-labels",
        type: "symbol",
        source: "farm-change-zones",
        layout: {
          "text-field": zoneLabelField(map),
          "text-font": ["Noto Sans Regular"],
          "text-size": 13,
          "text-line-height": 1.25,
          "text-allow-overlap": false
        },
        paint: {
          "text-color": "#6e2e0d",
          "text-halo-color": "#fff7ef",
          "text-halo-width": 2,
          "text-opacity": ["case", ["get", "dimmed"], 0.2, 1]
        }
      });
    } catch {
      // Field labels are optional; geometry and spatial fit must still load.
    }
  }
}

function updateFieldSource(
  map: Map,
  fields: FieldBoundary[],
  visibleFieldIds: string[] | null,
  fieldAttention: Record<string, FieldAttention> | undefined,
  changeZones: ChangeZone[]
) {
  const source = map.getSource("farm-fields") as maplibregl.GeoJSONSource | undefined;
  source?.setData(fieldCollection(fields, visibleFieldIds, fieldAttention, changeZones));
  const zones = map.getSource("farm-change-zones") as maplibregl.GeoJSONSource | undefined;
  zones?.setData(zoneCollection(changeZones, fields, visibleFieldIds));
}

function setSelectedPaint(map: Map, selectedFieldId: string | null) {
  if (!map.getLayer("farm-fields-fill")) return;
  map.setPaintProperty("farm-fields-fill", "fill-color", fieldColorExpression(selectedFieldId));
  map.setPaintProperty("farm-fields-fill", "fill-opacity", fieldFillOpacityExpression(selectedFieldId));
  if (map.getLayer("farm-fields-selected-outline")) {
    map.setPaintProperty(
      "farm-fields-selected-outline",
      "line-width",
      selectedOutlineWidthExpression(selectedFieldId)
    );
    map.setPaintProperty(
      "farm-fields-selected-outline",
      "line-opacity",
      selectedOutlineOpacityExpression(selectedFieldId)
    );
  }
  map.setPaintProperty("farm-fields-line", "line-color", fieldLineColorExpression(selectedFieldId));
  map.setPaintProperty("farm-fields-line", "line-width", fieldLineWidthExpression(selectedFieldId));
  map.setPaintProperty("farm-fields-line", "line-opacity", fieldLineOpacityExpression(selectedFieldId));
  if (map.getLayer("farm-fields-labels")) {
    map.setPaintProperty("farm-fields-labels", "text-color", [
      "case", ["==", ["get", "id"], selectedFieldId ?? ""], "#202a24", "#5f6b63"
    ]);
    map.setPaintProperty("farm-fields-labels", "text-opacity", fieldLabelOpacityExpression(selectedFieldId));
  }
}

function selectedExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["==", ["get", "id"], selectedFieldId ?? ""];
}

function priorityExpression(): ExpressionSpecification {
  return ["==", ["get", "priority"], true];
}

function attentionColorExpression(): ExpressionSpecification {
  return [
    "match", ["get", "attention"],
    "attention", ATTENTION_COLORS.attention,
    "clear", ATTENTION_COLORS.clear,
    ATTENTION_COLORS.pending
  ];
}

function fieldColorExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", selectedExpression(selectedFieldId), "#d0a143", attentionColorExpression()];
}

function fieldFillOpacityExpression(selectedFieldId: string | null): ExpressionSpecification {
  return [
    "case",
    ["get", "dimmed"], 0.012,
    ["all", selectedExpression(selectedFieldId), priorityExpression()], 0.24,
    selectedExpression(selectedFieldId), 0.24,
    ["all", priorityExpression(), ["get", "hasZone"]], 0.04,
    priorityExpression(), 0.14,
    ["==", ["get", "attention"], "clear"], 0.08,
    0.04
  ];
}

function fieldLineColorExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", selectedExpression(selectedFieldId), "#f3d16f", attentionColorExpression()];
}

function fieldLineWidthExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", selectedExpression(selectedFieldId), 2.2, priorityExpression(), 2.4, 1.8];
}

function fieldLineOpacityExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", ["get", "dimmed"], 0.22, selectedExpression(selectedFieldId), 1, 0.92];
}

function fieldLabelOpacityExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", ["get", "hasZone"], 0, ["get", "dimmed"], 0.24, selectedExpression(selectedFieldId), 1, 0.78];
}

function selectedOutlineWidthExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", selectedExpression(selectedFieldId), 6, 0];
}

function selectedOutlineOpacityExpression(selectedFieldId: string | null): ExpressionSpecification {
  return ["case", selectedExpression(selectedFieldId), 0.92, 0];
}

function fieldCameraKey(fields: FieldBoundary[], selectedFieldId: string | null): string {
  const selected = fields.find((field) => field.id === selectedFieldId);
  const candidates = selected ? [selected] : fields;
  return `${selectedFieldId ?? "overview"}:${candidates
    .map((field) => `${field.id}:${JSON.stringify(field.geometry)}`)
    .sort()
    .join("|")}`;
}

function fitFields(map: Map, fields: FieldBoundary[], selectedFieldId: string | null) {
  const selected = fields.find((field) => field.id === selectedFieldId);
  const candidates = selected ? [selected] : fields;
  const container = map.getContainer();
  const rect = container.getBoundingClientRect();
  const viewport = container.parentElement?.querySelector(`.${styles.mapViewport}`);
  if (!viewport) return;
  const frame = viewport.getBoundingClientRect();
  const compact = window.matchMedia("(max-width: 720px)").matches;
  const sheet = compact
    ? viewport.closest(`.${styles.workspace}`)?.querySelector(`.${styles.inspector}`)?.getBoundingClientRect()
    : null;
  const top = sheet?.height ? Math.max(0, frame.top) : frame.top;
  const bottom = sheet?.height ? Math.min(frame.bottom, sheet.top) : frame.bottom;
  const visibleHeight = bottom - top;
  if (frame.width < 2 || visibleHeight < 2) return;

  const controls = container.querySelector(".agri-map-controls")?.getBoundingClientRect();
  const marginX = Math.min(76, frame.width * .1);
  const marginY = Math.min(84, visibleHeight * .12);
  // Keep fields clear of the context card and legend, whichever edge each one occupies.
  let topSpace = 0;
  let bottomSpace = 0;
  viewport.querySelectorAll(`.${styles.mapContext}, .${styles.mapLegend}`).forEach((overlay) => {
    const box = overlay.getBoundingClientRect();
    if (!box.height || box.bottom <= top || box.top >= bottom) return;
    if (box.top + box.height / 2 < top + visibleHeight / 2) topSpace = Math.max(topSpace, box.bottom - top + 8);
    else bottomSpace = Math.max(bottomSpace, bottom - box.top + 8);
  });
  // The selected mobile sheet moves attribution to the top left.
  const credits = sheet?.height
    ? container.querySelector(".maplibregl-ctrl-attrib")?.getBoundingClientRect()
    : null;
  const creditSpace = credits?.height ? credits.bottom - top + 4 : 0;
  const rightSpace = controls ? frame.right - controls.left + 8 : 0;
  // Persistent padding makes zoom buttons and keyboard zoom use the same visible center.
  map.setPadding({
    top: Math.round(top - rect.top + Math.min(visibleHeight * .45, Math.max(marginY, topSpace, creditSpace))),
    bottom: Math.round(rect.bottom - bottom + Math.min(visibleHeight * .45, Math.max(marginY, bottomSpace))),
    left: Math.round(frame.left - rect.left + marginX),
    right: Math.round(rect.right - frame.right + Math.min(frame.width * .45, Math.max(marginX, rightSpace)))
  });

  const points = candidates.flatMap((field) => field.geometry.coordinates[0] ?? []);
  if (!points.length) return;
  const bounds = new LngLatBounds([points[0][0], points[0][1]], [points[0][0], points[0][1]]);
  points.forEach(([longitude, latitude]) => bounds.extend([longitude, latitude]));
  map.fitBounds(bounds, { padding: 0, maxZoom: selected ? 17.5 : 16, duration: 0 });
}
