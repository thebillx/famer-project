"use client";

import maplibregl, { LngLatBounds, Map, Marker, type IControl } from "maplibre-gl";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { mapStyle, type MapView } from "../lib/map-style";
import type { MapStill } from "../lib/map-still";
import type { GeoJsonPolygon } from "../lib/types";
import { Button } from "./Button";
import { MapCreditsDetails, MapWatermark, writeFullCredits } from "./MapCredits";
import { LogoutButton, mapWorkspaceStyles } from "./MapWorkspaceShell";
import { FormInput } from "./Primitives";
import draw from "./field-draw.module.css";

type LngLat = [number, number];
export type EntryMode = "map" | "coordinates";
type MapStatus = "loading" | "ready" | "error";

const THAILAND_CENTER: LngLat = [100.5232, 13.7367];
const THAILAND_ZOOM = 5.4;
const THAILAND_BOUNDS: [LngLat, LngLat] = [
  [97.34, 5.61],
  [105.64, 20.47]
];
const THAILAND_BOUNDS_ERROR = "พิกัดต้องอยู่ในกรอบพื้นที่ให้บริการประเทศไทยโดยประมาณ";
const CROSSING_COLOR = "#aa3339";
const FALLBACK_VIEWBOX = { width: 640, height: 360, padding: 42 };

function isWithinThailandBounds([longitude, latitude]: LngLat) {
  return (
    longitude >= THAILAND_BOUNDS[0][0] &&
    longitude <= THAILAND_BOUNDS[1][0] &&
    latitude >= THAILAND_BOUNDS[0][1] &&
    latitude <= THAILAND_BOUNDS[1][1]
  );
}

function closedPolygon(points: LngLat[]): GeoJsonPolygon {
  return { type: "Polygon", coordinates: [[...points, points[0]]] };
}

function orientation(a: LngLat, b: LngLat, c: LngLat) {
  const first = (b[0] - a[0]) * (c[1] - a[1]);
  const second = (b[1] - a[1]) * (c[0] - a[0]);
  const value = first - second;
  const epsilon = Number.EPSILON * 64 * Math.max(Math.abs(first), Math.abs(second), 1);
  if (Math.abs(value) <= epsilon) return 0;
  return value > 0 ? 1 : -1;
}

function pointOnSegment(a: LngLat, b: LngLat, point: LngLat) {
  return (
    point[0] >= Math.min(a[0], b[0]) - 1e-10 &&
    point[0] <= Math.max(a[0], b[0]) + 1e-10 &&
    point[1] >= Math.min(a[1], b[1]) - 1e-10 &&
    point[1] <= Math.max(a[1], b[1]) + 1e-10
  );
}

function segmentsIntersect(a: LngLat, b: LngLat, c: LngLat, d: LngLat) {
  const first = orientation(a, b, c);
  const second = orientation(a, b, d);
  const third = orientation(c, d, a);
  const fourth = orientation(c, d, b);
  if (first !== second && third !== fourth) return true;
  return (
    (first === 0 && pointOnSegment(a, b, c)) ||
    (second === 0 && pointOnSegment(a, b, d)) ||
    (third === 0 && pointOnSegment(c, d, a)) ||
    (fourth === 0 && pointOnSegment(c, d, b))
  );
}

function hasSelfIntersection(points: LngLat[]) {
  if (points.length < 4) return false;
  for (let first = 0; first < points.length; first += 1) {
    const firstEnd = (first + 1) % points.length;
    for (let second = first + 1; second < points.length; second += 1) {
      const secondEnd = (second + 1) % points.length;
      if (first === second || firstEnd === second || secondEnd === first) continue;
      if (segmentsIntersect(points[first], points[firstEnd], points[second], points[secondEnd])) {
        return true;
      }
    }
  }
  return false;
}

function fallbackPreviewPoints(points: LngLat[]) {
  if (!points.length) return [] as Array<[number, number]>;
  const meanLatitude =
    (points.reduce((sum, [, latitude]) => sum + latitude, 0) / points.length) * (Math.PI / 180);
  const longitudeScale = Math.max(Math.cos(meanLatitude), 1e-6);
  const projected = points.map(([longitude, latitude]) => [longitude * longitudeScale, latitude]);
  const xValues = projected.map(([x]) => x);
  const yValues = projected.map(([, y]) => y);
  const minX = Math.min(...xValues);
  const maxX = Math.max(...xValues);
  const minY = Math.min(...yValues);
  const maxY = Math.max(...yValues);
  const xSpan = Math.max(maxX - minX, 1e-6);
  const ySpan = Math.max(maxY - minY, 1e-6);
  const innerWidth = FALLBACK_VIEWBOX.width - FALLBACK_VIEWBOX.padding * 2;
  const innerHeight = FALLBACK_VIEWBOX.height - FALLBACK_VIEWBOX.padding * 2;
  const scale = Math.min(innerWidth / xSpan, innerHeight / ySpan);
  const renderedWidth = xSpan * scale;
  const renderedHeight = ySpan * scale;
  const offsetX = FALLBACK_VIEWBOX.padding + (innerWidth - renderedWidth) / 2;
  const offsetY = FALLBACK_VIEWBOX.padding + (innerHeight - renderedHeight) / 2;
  return projected.map(([x, y]) => [
    offsetX + (x - minX) * scale,
    FALLBACK_VIEWBOX.height - offsetY - (y - minY) * scale
  ]);
}

/** The same buttons as the field page's map, without the ones that need saved fields. */
class ZoomButtons implements IControl {
  private container: HTMLElement | null = null;

  onAdd(map: Map): HTMLElement {
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl agri-map-controls";
    for (const [label, glyph, zoom] of [["ขยายแผนที่", "+", () => map.zoomIn()], ["ย่อแผนที่", "−", () => map.zoomOut()]] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", label);
      button.title = label;
      button.textContent = glyph;
      button.addEventListener("click", () => zoom());
      this.container.append(button);
    }
    return this.container;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = null;
  }
}

function drawingInstruction(
  mode: EntryMode,
  pointCount: number,
  invalid: boolean,
  mapStatus: MapStatus
) {
  if (invalid) return "เส้นขอบเขตตัดกัน โปรดลากหมุดหรือย้อนกลับ 1 จุดเพื่อแก้ไขก่อนบันทึก";
  if (mapStatus === "loading") {
    return mode === "coordinates"
      ? "แผนที่กำลังโหลด จุดที่กรอกจะปรากฏบนแผนที่เมื่อพร้อม"
      : "กำลังโหลดแผนที่เพื่อเริ่มวาดขอบเขต";
  }
  if (mapStatus === "error") {
    if (pointCount >= 3) return "แสดงตัวอย่างขอบเขตจากพิกัดแล้ว แก้ไขจุดได้ด้านล่างหรือกดลองโหลดแผนที่อีกครั้ง";
    return mode === "coordinates"
      ? "แผนที่ใช้ไม่ได้ชั่วคราว คุณยังกรอกพิกัดและบันทึกได้"
      : "แผนที่ใช้ไม่ได้ชั่วคราว เปลี่ยนเป็นกรอกพิกัดหรือกดลองโหลดอีกครั้ง";
  }
  if (mode === "coordinates") {
    return pointCount >= 3
      ? "ขอบเขตพร้อมบันทึก คุณยังเพิ่มพิกัดหรือลากจุดบนแผนที่เพื่อปรับได้"
      : `ใส่พิกัดอีก ${Math.max(3 - pointCount, 1)} จุด`;
  }
  if (pointCount === 0) return "เลื่อนไปหาแปลงของคุณ แล้วแตะมุมแรก";
  if (pointCount === 1) return "แตะบนแผนที่เพื่อเพิ่มจุดที่ 2";
  if (pointCount === 2) return "เพิ่มอีก 1 จุดเพื่อสร้างขอบเขต";
  return "ขอบเขตพร้อมบันทึก เพิ่มจุดต่อหรือลากหมุดเพื่อปรับได้";
}

export function MapStillPicture({ still }: { still: MapStill }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture made in this browser, nothing to optimize */}
      <img src={still.src} alt="" className={draw.still} style={{ width: still.width }} />
      <MapWatermark />
    </>
  );
}

export function FieldMap({
  initialGeometry,
  onGeometryChange,
  onPointCountChange,
  onMapStatusChange,
  onEntryModeChange,
  editable = false,
  startView,
  still,
  panel
}: {
  initialGeometry?: GeoJsonPolygon;
  onGeometryChange?: (geometry: GeoJsonPolygon | null) => void;
  onPointCountChange?: (count: number) => void;
  onMapStatusChange?: (status: MapStatus) => void;
  onEntryModeChange?: (mode: EntryMode) => void;
  editable?: boolean;
  /** Where an empty map opens. Read once; without it the whole country shows. */
  startView?: MapView;
  /** The last page's picture of the same view, shown until this map is ready. */
  still?: MapStill | null;
  /**
   * Drawing-page layout: the map fills the page and a glass panel over it holds these parts around
   * the method switch and coordinate form. Without it the map and its controls stack as before.
   */
  panel?: { top: ReactNode; bottom: ReactNode };
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const [openingView] = useState<MapView>(startView ?? { center: THAILAND_CENTER, zoom: THAILAND_ZOOM });
  const mapRef = useRef<Map | null>(null);
  const creditsHostRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const dragStateRef = useRef({ dragging: false, markerDragging: false });
  const entryModeRef = useRef<EntryMode>("map");
  const mapReadyRef = useRef(false);
  const pointsRef = useRef<LngLat[]>(
    initialGeometry ? (initialGeometry.coordinates[0].slice(0, -1) as LngLat[]) : []
  );
  const [entryMode, setEntryMode] = useState<EntryMode>("map");
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [tilesLate, setTilesLate] = useState(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [geolocationAvailable, setGeolocationAvailable] = useState(false);
  const [latitudeInput, setLatitudeInput] = useState("");
  const [longitudeInput, setLongitudeInput] = useState("");
  const [coordinateError, setCoordinateError] = useState<string | null>(null);
  const [points, setPoints] = useState<LngLat[]>(() =>
    initialGeometry ? (initialGeometry.coordinates[0].slice(0, -1) as LngLat[]) : []
  );
  const styleUrl = mapStyle();
  const draftHasSelfIntersection = points.length >= 4 && hasSelfIntersection(points);
  const fallbackPoints = mapError && !mapLoaded ? fallbackPreviewPoints(points) : [];

  const changeEntryMode = (mode: EntryMode) => {
    entryModeRef.current = mode;
    setEntryMode(mode);
    onEntryModeChange?.(mode);
    setCoordinateError(null);
  };

  useEffect(() => {
    if (!containerRef.current) return;
    onMapStatusChange?.("loading");
    let map: Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: styleUrl,
        center: pointsRef.current[0] ?? openingView.center,
        zoom: pointsRef.current.length ? 14 : openingView.zoom,
        maxBounds: editable ? THAILAND_BOUNDS : undefined,
        attributionControl: false
      });
    } catch {
      setMapLoaded(false);
      setMapError("ไม่สามารถโหลดแผนที่พื้นฐานได้ กรุณาใช้กรอกพิกัดหรือกดลองโหลดอีกครั้ง");
      onMapStatusChange?.("error");
      return;
    }
    mapReadyRef.current = false;
    const removeCredits = writeFullCredits(map, creditsHostRef.current);
    mapRef.current = map;
    const canvas = map.getCanvas();
    const handleContextLost = () => {
      mapReadyRef.current = false;
      setMapLoaded(false);
      setMapError("แผนที่หยุดทำงานชั่วคราว กรุณากดลองโหลดอีกครั้ง");
      onMapStatusChange?.("error");
    };
    canvas.addEventListener("webglcontextlost", handleContextLost);
    if (panel) map.addControl(new ZoomButtons(), "bottom-right");
    else map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");
    let lateTimer: number | undefined;
    map.on("movestart", () => {
      lateTimer ??= window.setTimeout(() => setTilesLate(!map.areTilesLoaded()), 800);
    });
    map.on("idle", () => {
      window.clearTimeout(lateTimer);
      lateTimer = undefined;
      setTilesLate(false);
    });
    const handleOnline = () => {
      if (!mapReadyRef.current) return;
      setMapError(null);
      // Pictures asked for while offline are not asked for again by themselves.
      for (const [id, source] of Object.entries(map.getStyle().sources)) {
        if (source.type === "raster" || source.type === "vector") map.refreshTiles(id);
      }
    };
    window.addEventListener("online", handleOnline);
    map.on("dragstart", () => {
      dragStateRef.current.dragging = true;
    });
    map.on("dragend", () => {
      window.setTimeout(() => {
        dragStateRef.current.dragging = false;
      }, 0);
    });
    map.on("click", (event) => {
      if (!editable || !mapReadyRef.current || entryModeRef.current !== "map") return;
      if (dragStateRef.current.dragging || dragStateRef.current.markerDragging) return;
      const target = event.originalEvent.target as HTMLElement | null;
      if (target?.closest(".maplibregl-ctrl, .maplibregl-marker")) return;
      const point: LngLat = [event.lngLat.lng, event.lngLat.lat];
      if (!isWithinThailandBounds(point)) {
        setCoordinateError(THAILAND_BOUNDS_ERROR);
        return;
      }
      setCoordinateError(null);
      setPoints((current) => [...current, point]);
    });
    map.on("load", () => {
      mapReadyRef.current = true;
      setMapLoaded(true);
      setMapError(null);
      onMapStatusChange?.("ready");
      syncMap(map, pointsRef.current, editable && hasSelfIntersection(pointsRef.current));
      if (editable && pointsRef.current.length) {
        fitCoordinateSequence(map, pointsRef.current);
      } else {
        fitGeometry(map, pointsRef.current);
      }
    });
    map.on("error", () => {
      // Without a connection the page says so once, and the map catches up when it is back.
      if (mapReadyRef.current && !navigator.onLine) return;
      setMapError("ไม่สามารถโหลดแผนที่พื้นฐานได้ กรุณาตรวจสอบการเชื่อมต่อหรือค่าแผนที่");
      if (!mapReadyRef.current) onMapStatusChange?.("error");
    });
    return () => {
      mapReadyRef.current = false;
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      window.clearTimeout(lateTimer);
      window.removeEventListener("online", handleOnline);
      setTilesLate(false);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      removeCredits();
      map.remove();
      if (mapRef.current === map) mapRef.current = null;
    };
  }, [editable, mapAttempt, onMapStatusChange, openingView, styleUrl]);

  useEffect(() => {
    setGeolocationAvailable(typeof navigator !== "undefined" && "geolocation" in navigator);
  }, []);

  useEffect(() => {
    pointsRef.current = points;
    onPointCountChange?.(points.length);
    onGeometryChange?.(
      points.length >= 3 && !draftHasSelfIntersection ? closedPolygon(points) : null
    );
    const map = mapRef.current;
    if (map && mapReadyRef.current) syncMap(map, points, draftHasSelfIntersection);
  }, [draftHasSelfIntersection, editable, onGeometryChange, onPointCountChange, points]);

  function syncMap(map: Map, currentPoints: LngLat[], crossed: boolean) {
    if (!mapReadyRef.current) return;
    renderGeometry(map, currentPoints, crossed);
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];
    if (!editable) return;
    currentPoints.forEach((point, index) => {
      const element = document.createElement("div");
      element.className = "as-field-vertex-marker";
      element.textContent = String(index + 1);
      element.setAttribute("aria-hidden", "true");
      const marker = new maplibregl.Marker({ element, draggable: true })
        .setLngLat(point)
        .addTo(map);
      marker.on("dragstart", () => {
        dragStateRef.current.markerDragging = true;
      });
      marker.on("dragend", () => {
        const lngLat = marker.getLngLat();
        const nextPoint: LngLat = [lngLat.lng, lngLat.lat];
        if (!isWithinThailandBounds(nextPoint)) {
          marker.setLngLat(point);
          setCoordinateError(THAILAND_BOUNDS_ERROR);
          window.setTimeout(() => {
            dragStateRef.current.markerDragging = false;
          }, 0);
          return;
        }
        setCoordinateError(null);
        setPoints((current) =>
          current.map((existing, existingIndex) =>
            existingIndex === index ? nextPoint : existing
          )
        );
        window.setTimeout(() => {
          dragStateRef.current.markerDragging = false;
        }, 0);
      });
      markersRef.current.push(marker);
    });
  }

  function renderGeometry(map: Map, currentPoints: LngLat[], crossed: boolean) {
    const ring = currentPoints.length >= 3 ? closedPolygon(currentPoints) : null;
    // A crossed ring can disappear during polygon tessellation. Its ordered edges are still drawable.
    const geometry = ring && crossed
      ? { type: "LineString" as const, coordinates: ring.coordinates[0] }
      : ring;
    const collection = {
      type: "FeatureCollection" as const,
      features: geometry ? [{ type: "Feature" as const, properties: { crossed }, geometry }] : []
    };
    if (!map.getSource("field")) {
      map.addSource("field", { type: "geojson", data: collection });
      map.addLayer({
        id: "field-fill",
        type: "fill",
        source: "field",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#2f8f55", "fill-opacity": 0.22 }
      });
      map.addLayer({
        id: "field-line",
        type: "line",
        source: "field",
        paint: { "line-color": ["case", ["==", ["get", "crossed"], true], CROSSING_COLOR, "#173f35"], "line-width": 3 }
      });
      return;
    }
    const source = map.getSource("field") as maplibregl.GeoJSONSource;
    source.setData(collection);
  }

  function fitGeometry(map: Map, currentPoints: LngLat[]) {
    if (editable || currentPoints.length < 3) return;
    const bounds = new LngLatBounds(currentPoints[0], currentPoints[0]);
    currentPoints.forEach((point) => bounds.extend(point));
    map.fitBounds(bounds, { padding: 72, maxZoom: 16, duration: 0 });
  }

  /** How much of the map's right side the panel covers; nothing where the panel sits below the map. */
  function coveredRight() {
    const box = containerRef.current?.getBoundingClientRect();
    const side = panelRef.current?.getBoundingClientRect();
    return box && side && side.top < box.bottom && side.left > box.left ? box.right - side.left : 0;
  }

  function fitCoordinateSequence(map: Map, currentPoints: LngLat[]) {
    if (!mapReadyRef.current || !currentPoints.length) return;
    if (currentPoints.length === 1) {
      map.easeTo({ center: currentPoints[0], zoom: Math.max(map.getZoom(), 15), offset: [-coveredRight() / 2, 0], duration: 0 });
      return;
    }
    const bounds = new LngLatBounds(currentPoints[0], currentPoints[0]);
    currentPoints.forEach((point) => bounds.extend(point));
    map.fitBounds(bounds, { padding: { top: 72, bottom: 72, left: 72, right: 72 + coveredRight() }, maxZoom: 16, duration: 0 });
  }

  function locateMe() {
    if (!navigator.geolocation || !mapRef.current) {
      setLocationStatus("เบราว์เซอร์นี้ไม่รองรับการระบุตำแหน่ง");
      return;
    }
    setLocationStatus("กำลังค้นหาตำแหน่ง…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const point: LngLat = [position.coords.longitude, position.coords.latitude];
        if (!isWithinThailandBounds(point)) {
          setLocationStatus("ตำแหน่งปัจจุบันอยู่นอกกรอบพื้นที่ให้บริการประเทศไทยโดยประมาณ");
          return;
        }
        setLocationStatus(null);
        mapRef.current?.flyTo({
          center: point,
          zoom: 15,
          offset: [-coveredRight() / 2, 0],
          essential: true
        });
      },
      () => {
        setLocationStatus("ไม่สามารถใช้ตำแหน่งปัจจุบันได้");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function retryMap() {
    setMapError(null);
    setMapLoaded(false);
    onMapStatusChange?.("loading");
    setMapAttempt((current) => current + 1);
  }

  function addCoordinatePoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const latitude = Number(latitudeInput.trim());
    const longitude = Number(longitudeInput.trim());
    if (!latitudeInput.trim() || !longitudeInput.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      setCoordinateError("กรุณากรอกละติจูดและลองจิจูดเป็นเลขทศนิยม");
      return;
    }
    const point: LngLat = [longitude, latitude];
    if (!isWithinThailandBounds(point)) {
      setCoordinateError(THAILAND_BOUNDS_ERROR);
      return;
    }
    const duplicate = points.some(
      ([existingLongitude, existingLatitude]) =>
        Math.abs(existingLongitude - longitude) < 1e-9 && Math.abs(existingLatitude - latitude) < 1e-9
    );
    if (duplicate) {
      setCoordinateError("พิกัดนี้ถูกเพิ่มแล้ว");
      return;
    }

    setPoints((current) => [...current, point]);
    setLatitudeInput("");
    setLongitudeInput("");
    setCoordinateError(null);
    const map = mapRef.current;
    if (map && mapReadyRef.current) fitCoordinateSequence(map, [...points, point]);
    document.getElementById("field-coordinate-latitude")?.focus({ preventScroll: true });
  }

  function removePoint(index: number) {
    setCoordinateError(null);
    setPoints((current) => current.filter((_, currentIndex) => currentIndex !== index));
  }

  const undoPoint = () => {
    setCoordinateError(null);
    setPoints((current) => current.slice(0, -1));
  };
  const clearPoints = () => {
    setCoordinateError(null);
    setPoints([]);
  };

  const mapBox = (
      <div
        className={panel ? draw.canvas : "relative overflow-hidden rounded-[var(--as-radius-xl)] border border-[var(--as-border)] bg-[var(--as-surface-map)] shadow-[var(--as-shadow-lg)]"}
        data-entry-mode={editable ? entryMode : undefined}
      >
        <div
          ref={containerRef}
          className="bg-[var(--as-surface-map)]"
          style={panel ? { height: "100%" } : { height: "62vh", minHeight: 420 }}
          aria-label="Field map"
          data-map-style-url={typeof styleUrl === "string" ? styleUrl : "satellite-basemap-style"}
          data-vertex-count={points.length}
          data-map-ready={mapLoaded ? "true" : "false"}
          data-map-status={mapError && !mapLoaded ? "error" : mapLoaded ? "ready" : "loading"}
          data-polygon-preview={
            draftHasSelfIntersection ? "invalid" : points.length >= 3 ? "ready" : "incomplete"
          }
          data-map-bounds={editable ? "97.34,5.61,105.64,20.47" : undefined}
        />
        {still && !mapLoaded && !mapError ? <MapStillPicture still={still} /> : null}
        {fallbackPoints.length > 0 ? (
          <div
            className={`absolute inset-0 z-10 flex flex-col bg-[var(--as-surface-map)] p-5 ${panel ? draw.sketch : ""}`}
            aria-label="ตัวอย่างขอบเขตจากพิกัด"
          >
            <div>
              <p className="text-xs font-bold text-[var(--as-primary)]">ตัวอย่างขอบเขตจากพิกัด</p>
              <p className="mt-1 text-sm text-[var(--as-ink-muted)]">
                แผนที่พื้นฐานโหลดไม่ได้ รูปนี้แสดงตามพิกัดที่กรอกไว้
              </p>
            </div>
            <svg
              className="min-h-0 w-full flex-1"
              viewBox={`0 0 ${FALLBACK_VIEWBOX.width} ${FALLBACK_VIEWBOX.height}`}
              role="img"
              aria-label="เส้นขอบเขตจากจุดพิกัด"
            >
              {fallbackPoints.length >= 3 ? (
                <polygon
                  points={fallbackPoints.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill={draftHasSelfIntersection ? "none" : "rgba(47, 143, 85, 0.22)"}
                  stroke={draftHasSelfIntersection ? CROSSING_COLOR : "#173f35"}
                  strokeWidth="4"
                  strokeLinejoin="round"
                />
              ) : null}
              {fallbackPoints.length === 2 ? (
                <polyline
                  points={fallbackPoints.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill="none"
                  stroke="#173f35"
                  strokeWidth="4"
                  strokeLinejoin="round"
                />
              ) : null}
              {fallbackPoints.map(([x, y], index) => (
                <g key={`${x}-${y}-${index}`}>
                  <circle cx={x} cy={y} r="22" fill="#2f8f55" stroke="#fffef9" strokeWidth="4" />
                  <text x={x} y={y + 8} textAnchor="middle" fill="#fffef9" fontSize="24" fontWeight="800">
                    {index + 1}
                  </text>
                </g>
              ))}
            </svg>
            <button type="button" onClick={retryMap} className="min-h-11 self-start rounded-[var(--as-radius-sm)] border border-[var(--as-border-strong)] bg-white px-4 text-sm font-bold text-[var(--as-primary)]">
              ลองโหลดอีกครั้ง
            </button>
          </div>
        ) : null}
        <div hidden={fallbackPoints.length > 0} className={`pointer-events-none absolute left-3 right-3 top-3 flex flex-wrap items-start justify-between gap-3 ${panel ? draw.hint : ""}`}>
          <div className="max-w-[min(82%,34rem)] rounded-2xl border border-[var(--as-border)] bg-white/94 px-3 py-2 shadow-[var(--as-shadow-sm)] backdrop-blur">
            <p className="text-xs font-bold text-[var(--as-primary)]">
              {editable ? `กำหนดขอบเขต · ${points.length} จุด` : "ขอบเขตที่บันทึกแล้ว"}
            </p>
            {editable ? (
              <p role="status" className="mt-1 text-xs leading-5 text-[var(--as-ink-muted)]">
                {drawingInstruction(
                  entryMode,
                  points.length,
                  draftHasSelfIntersection,
                  mapError && !mapLoaded ? "error" : mapLoaded ? "ready" : "loading"
                )}
              </p>
            ) : null}
          </div>
        </div>

        {mapLoaded ? <MapWatermark /> : null}
        {panel && mapLoaded && tilesLate && !mapError ? <p className={draw.mapWait} role="status">กำลังโหลดแผนที่…</p> : null}
        {!mapLoaded && !mapError && !still ? (
          <div className="absolute bottom-4 left-4 rounded-[var(--as-radius-md)] bg-white px-3 py-2 text-sm font-semibold text-[var(--as-primary)] shadow-[var(--as-shadow-sm)]">
            กำลังโหลดแผนที่…
          </div>
        ) : null}
        {mapError && fallbackPoints.length === 0 ? (
          <div
            role="alert"
            className={`${panel ? draw.mapAlert : "bottom-8 left-4"} absolute flex max-w-sm flex-wrap items-center gap-2 rounded-[var(--as-radius-md)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] px-3 py-2 text-sm font-semibold text-[var(--as-danger)] shadow-[var(--as-shadow-sm)]`}
          >
            <span>{mapError}</span>
            <button
              type="button"
              className="min-h-9 rounded-[var(--as-radius-sm)] border border-[var(--as-danger)] px-2 text-xs font-bold hover:bg-white"
              onClick={retryMap}
            >
              ลองโหลดอีกครั้ง
            </button>
          </div>
        ) : null}
        {geolocationAvailable && mapLoaded && !mapError ? (
          <button
            type="button"
            onClick={locateMe}
            className={`${panel ? draw.locate : "bottom-24 right-4"} absolute min-h-11 rounded-[var(--as-radius-sm)] border border-[var(--as-border)] bg-white/92 px-4 text-sm font-bold text-[var(--as-primary)] shadow-[var(--as-shadow-sm)] backdrop-blur transition hover:bg-[var(--as-surface-soft)]`}
          >
            ไปที่ตำแหน่งฉัน
          </button>
        ) : null}
        {locationStatus ? (
          <div className={`${panel ? draw.locateStatus : "bottom-36 right-4"} absolute max-w-xs rounded-[var(--as-radius-sm)] border border-[var(--as-border)] bg-white/94 px-3 py-2 text-sm text-[var(--as-ink-muted)] shadow-[var(--as-shadow-sm)]`}>
            {locationStatus}
          </div>
        ) : null}
        {panel && editable ? (
          <div className={draw.tools}>
            <button type="button" onClick={undoPoint} disabled={!points.length}>ย้อนกลับ 1 จุด</button>
            <button type="button" onClick={clearPoints} disabled={!points.length}>ล้างขอบเขต</button>
          </div>
        ) : null}
      </div>
  );

  const editorAlerts = (
    <>
          {coordinateError ? (
            <p
              role="alert"
              className="rounded-[var(--as-radius-sm)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] px-3 py-2 text-sm font-semibold text-[var(--as-danger)]"
            >
              {coordinateError}
            </p>
          ) : null}
          {draftHasSelfIntersection ? (
            <p
              role="alert"
              data-validation="self-intersection"
              className="rounded-[var(--as-radius-sm)] border border-[var(--as-danger)] bg-[var(--as-danger-soft)] px-3 py-2 text-sm font-semibold text-[var(--as-danger)]"
            >
              เส้นขอบเขตตัดกัน โปรดลากหมุดหรือย้อนกลับ 1 จุดเพื่อแก้ไขก่อนบันทึก
            </p>
          ) : null}

    </>
  );

  const coordinateSection = (
            <section
              className={panel ? draw.coordinates : "rounded-[var(--as-radius-lg)] border border-[var(--as-border)] bg-[var(--as-surface)] p-4 shadow-[var(--as-shadow-sm)]"}
              aria-label="เพิ่มจุดด้วยพิกัด"
            >
              <h2 className="font-bold text-[var(--as-primary)]">เพิ่มจุดด้วยพิกัด</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--as-ink-muted)]">
                ใส่พิกัดมุมแปลงทีละจุด เรียงไปรอบแปลง อย่างน้อย 3 จุด
              </p>
              <form className="mt-4 space-y-3" noValidate onSubmit={addCoordinatePoint}>
                <div className="grid gap-3 md:grid-cols-2">
                  <FormInput
                    id="field-coordinate-latitude"
                    label="ละติจูด"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={THAILAND_BOUNDS[0][1]}
                    max={THAILAND_BOUNDS[1][1]}
                    value={latitudeInput}
                    onChange={(event) => setLatitudeInput(event.target.value)}
                    hint="เช่น 18.7901"
                    aria-required="true"
                  />
                  <FormInput
                    label="ลองจิจูด"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={THAILAND_BOUNDS[0][0]}
                    max={THAILAND_BOUNDS[1][0]}
                    value={longitudeInput}
                    onChange={(event) => setLongitudeInput(event.target.value)}
                    hint="เช่น 98.9801"
                    aria-required="true"
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm">
                  เพิ่มจุดที่ {points.length + 1}
                </Button>
              </form>

              {points.length ? (
                <ol aria-label="รายการจุดพิกัด" className="mt-4 grid gap-2 text-sm text-[var(--as-ink-muted)]">
                  {points.map(([longitude, latitude], index) => (
                    <li
                      key={`${longitude}-${latitude}-${index}`}
                      className="flex min-h-11 items-center justify-between gap-3 rounded-[var(--as-radius-sm)] bg-[var(--as-surface-soft)] px-3 py-2"
                    >
                      <span>
                        <strong className="text-[var(--as-ink)]">จุด {index + 1}</strong>
                        {` · ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`}
                      </span>
                      <button
                        type="button"
                        className="min-h-11 min-w-11 rounded-[var(--as-radius-sm)] px-2 font-bold text-[var(--as-danger)] hover:bg-[var(--as-danger-soft)]"
                        aria-label={`ลบจุดที่ ${index + 1}`}
                        onClick={() => removePoint(index)}
                      >
                        ลบ
                      </button>
                    </li>
                  ))}
                </ol>
              ) : null}
            </section>
  );

  if (panel && editable) {
    return (
      <div className={`${mapWorkspaceStyles.workspace} ${draw.layout}`}>
        {mapBox}
        <div className={draw.signOut}><LogoutButton /></div>
        <aside ref={panelRef} className={draw.panel} aria-label="ข้อมูลแปลงใหม่">
          <div className={draw.panelScroll}>
            {panel.top}
            <div className={draw.method}>
              <p className={draw.methodLabel}>วิธีกำหนดขอบเขต</p>
              <div className={draw.segmented} role="group" aria-label="วิธีกำหนดขอบเขตแปลง">
                <button type="button" aria-pressed={entryMode === "map"} onClick={() => changeEntryMode("map")}>
                  วาดบนแผนที่
                </button>
                <button type="button" aria-pressed={entryMode === "coordinates"} onClick={() => changeEntryMode("coordinates")}>
                  กรอกพิกัด
                </button>
              </div>
            </div>
            {editorAlerts}
            {entryMode === "coordinates" ? coordinateSection : null}
            <MapCreditsDetails hostRef={creditsHostRef} />
          </div>
          {panel.bottom}
        </aside>
      </div>
    );
  }

  return (
    <section className="space-y-3">
      {editable ? (
        <div className="rounded-[var(--as-radius-lg)] border border-[var(--as-border)] bg-[var(--as-surface)] p-2 shadow-[var(--as-shadow-sm)]">
          <p className="px-2 pb-2 text-sm font-bold text-[var(--as-ink)]">เลือกวิธีกำหนดขอบเขต</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="วิธีกำหนดขอบเขตแปลง">
            <button
              type="button"
              className="as-field-entry-mode"
              aria-pressed={entryMode === "map"}
              onClick={() => changeEntryMode("map")}
            >
              <strong>วาดบนแผนที่</strong>
              <span>แตะตามมุมของแปลง</span>
            </button>
            <button
              type="button"
              className="as-field-entry-mode"
              aria-pressed={entryMode === "coordinates"}
              onClick={() => changeEntryMode("coordinates")}
            >
              <strong>กรอกพิกัด</strong>
              <span>ละติจูด / ลองจิจูด</span>
            </button>
          </div>
        </div>
      ) : null}

      {mapBox}
      <MapCreditsDetails hostRef={creditsHostRef} />

      {editable ? (
        <div className="space-y-3">
          {editorAlerts}

          {entryMode === "coordinates" ? (
            coordinateSection
          ) : (
            <p className="rounded-[var(--as-radius-md)] bg-[var(--as-surface-soft)] px-4 py-3 text-sm leading-6 text-[var(--as-ink-muted)]">
              แตะตามมุมของแปลงอย่างน้อย 3 จุด คุณสามารถลากหมายเลขบนแผนที่เพื่อปรับตำแหน่งได้
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 rounded-[var(--as-radius-lg)] border border-[var(--as-border)] bg-[var(--as-surface)] p-2 shadow-[var(--as-shadow-sm)]">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={undoPoint}
              disabled={!points.length}
            >
              ย้อนกลับ 1 จุด
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearPoints}
              disabled={!points.length}
            >
              ล้างขอบเขต
            </Button>
            {points.length < 3 ? (
              <span className="self-center text-sm text-[var(--as-ink-muted)]">
                ต้องมีอย่างน้อย 3 จุด · ตอนนี้ {points.length} จุด
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
