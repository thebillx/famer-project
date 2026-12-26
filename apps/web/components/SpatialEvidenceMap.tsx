"use client";

import maplibregl, { LngLatBounds, type Map } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { mapStyle, startWithCreditsClosed } from "../lib/map-style";
import type { FieldBoundary, GeoJsonMultiPolygon } from "../lib/types";
import { unionBounds, type SpatialBounds } from "../lib/spatial-registration";
import styles from "./observation-workspace.module.css";

type SpatialImage = { url: string; bounds: SpatialBounds };
const STYLE = mapStyle();
const FIT_MARGIN = 16;
// The background imagery is about 10 m per pixel (EOX tiles stop at z16, which MapLibre draws
// natively near map zoom 15); past this the fitted view only gets blurrier.
const FIT_MAX_ZOOM = 16.5;

/** Room to leave on each side for glass cards floating over the map (marked data-map-avoid). */
function avoidInsets(container: HTMLElement) {
  const box = container.getBoundingClientRect();
  const inset = { top: 0, right: 0, bottom: 0, left: 0 };
  container.closest("[data-map-surface]")?.querySelectorAll<HTMLElement>("[data-map-avoid]").forEach((element) => {
    const card = element.getBoundingClientRect();
    if (!card.width || !card.height || card.right <= box.left || card.left >= box.right || card.bottom <= box.top || card.top >= box.bottom) return;
    if (element.dataset.mapAvoid === "right") inset.right = Math.max(inset.right, box.right - card.left);
    if (element.dataset.mapAvoid === "top") inset.top = Math.max(inset.top, card.bottom - box.top);
    if (element.dataset.mapAvoid === "bottom") inset.bottom = Math.max(inset.bottom, box.bottom - card.top);
  });
  return inset;
}

/** Fit padding that clears the cards but always leaves the field at least a third of the map. */
function fitPadding(container: HTMLElement) {
  const inset = avoidInsets(container);
  const width = container.clientWidth;
  const height = container.clientHeight;
  const horizontal = Math.min(inset.left + inset.right, width * 0.66);
  const vertical = Math.min(inset.top + inset.bottom, height * 0.66);
  const share = (value: number, total: number, room: number) => (total ? value * room / total : 0);
  return {
    top: FIT_MARGIN + share(inset.top, inset.top + inset.bottom, vertical),
    bottom: FIT_MARGIN + share(inset.bottom, inset.top + inset.bottom, vertical),
    left: FIT_MARGIN + share(inset.left, inset.left + inset.right, horizontal),
    right: FIT_MARGIN + share(inset.right, inset.left + inset.right, horizontal),
  };
}

function fieldBounds(field: FieldBoundary): SpatialBounds {
  const ring = field.geometry.coordinates[0] ?? [];
  return [
    Math.min(...ring.map(([longitude]) => longitude)),
    Math.min(...ring.map(([, latitude]) => latitude)),
    Math.max(...ring.map(([longitude]) => longitude)),
    Math.max(...ring.map(([, latitude]) => latitude)),
  ];
}

function path(ctx: CanvasRenderingContext2D, map: Map, ring: number[][]) {
  ring.forEach(([longitude, latitude], index) => {
    const point = map.project([longitude, latitude]);
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
}

function polygon(ctx: CanvasRenderingContext2D, map: Map, rings: number[][][], fill = true) {
  ctx.beginPath();
  rings.forEach((ring) => path(ctx, map, ring));
  if (fill) ctx.fill("evenodd");
  ctx.stroke();
}

function placement(map: Map, bounds: SpatialBounds) {
  const northWest = map.project([bounds[0], bounds[3]]);
  const southEast = map.project([bounds[2], bounds[1]]);
  return { x: northWest.x, y: northWest.y, width: southEast.x - northWest.x, height: southEast.y - northWest.y };
}

function draw(
  canvas: HTMLCanvasElement,
  map: Map,
  field: FieldBoundary,
  images: Readonly<Record<string, HTMLImageElement>>,
  before: SpatialImage | undefined,
  after: SpatialImage | undefined,
  overlayBefore: SpatialImage | undefined,
  overlayAfter: SpatialImage | undefined,
  change: GeoJsonMultiPolygon | null | undefined,
  split: number,
): boolean {
  const context = canvas.getContext("2d");
  if (!context) return false;
  const container = map.getContainer();
  canvas.width = Math.max(1, container.clientWidth);
  canvas.height = Math.max(1, container.clientHeight);
  context.clearRect(0, 0, canvas.width, canvas.height);
  const divider = canvas.width * split / 100;

  const drawLayer = (layer: SpatialImage | undefined, left: number, right: number, withinField: boolean) => {
    if (!layer || !images[layer.url]) return;
    const rect = placement(map, layer.bounds);
    context.save();
    context.beginPath();
    context.rect(left, 0, right - left, canvas.height);
    context.clip();
    if (withinField) {
      context.beginPath();
      field.geometry.coordinates.forEach((ring) => path(context, map, ring));
      context.clip("evenodd");
      context.globalAlpha = 0.82;
    }
    context.drawImage(images[layer.url], rect.x, rect.y, rect.width, rect.height);
    context.restore();
  };

  drawLayer(before, 0, after ? divider : canvas.width, false);
  drawLayer(after, before ? divider : 0, canvas.width, false);
  drawLayer(overlayBefore, 0, overlayAfter ? divider : canvas.width, true);
  drawLayer(overlayAfter, overlayBefore ? divider : 0, canvas.width, true);
  if (change) {
    context.fillStyle = "rgba(181, 91, 56, .38)"; context.strokeStyle = "#b55b38"; context.lineWidth = 1.5;
    change.coordinates.forEach((rings) => polygon(context, map, rings));
  }
  const hasSpatialImage = Boolean(before || after || overlayBefore || overlayAfter);
  context.fillStyle = hasSpatialImage ? "rgba(181, 101, 67, .06)" : "rgba(0, 0, 0, 0)"; context.strokeStyle = "#f6f6ef"; context.lineWidth = 4;
  polygon(context, map, field.geometry.coordinates);
  context.strokeStyle = "#204a37"; context.lineWidth = 2;
  polygon(context, map, field.geometry.coordinates, false);
  return true;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("spatial image failed to load"));
    image.src = url;
  });
}

export type SpatialImageState = "loading" | "ready" | "error";

export function SpatialEvidenceMap({
  field, before, after, overlayBefore, overlayAfter, change, split = 50, label, renderKey, fitFrame = "default", onImageStateChange, credit,
}: {
  field: FieldBoundary;
  before?: SpatialImage;
  after?: SpatialImage;
  overlayBefore?: SpatialImage;
  overlayAfter?: SpatialImage;
  change?: GeoJsonMultiPolygon | null;
  split?: number;
  label: string;
  renderKey: string;
  /** Names which cards float over the map; the view refits (until the user moves it) when it changes. */
  fitFrame?: string;
  /** Extra credit for the imagery drawn on the map, shown behind the map's ⓘ button. */
  credit?: string;
  /** Reports the image layers' state on the current canvas: still loading, drawn, or failed to load or draw. */
  onImageStateChange?: (state: SpatialImageState) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({});
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [imageError, setImageError] = useState(false);
  // Set only from a draw of the current canvas and image set; cleared whenever either changes.
  const [drawnReady, setDrawnReady] = useState(false);
  const [drawFailed, setDrawFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const userInteractedRef = useRef(false);
  const layers = [before, after, overlayBefore, overlayAfter].filter((layer): layer is SpatialImage => Boolean(layer));
  const extent = unionBounds([fieldBounds(field), ...layers.map((layer) => layer.bounds)]);
  const [west, south, east, north] = extent;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const canvas = document.createElement("canvas");
    canvas.className = styles.evidenceCanvas;
    canvas.dataset.evidenceCanvas = "true";
    container.appendChild(canvas); canvasRef.current = canvas;
    const map = new maplibregl.Map({
      container, style: STYLE, center: [(west + east) / 2, (south + north) / 2], zoom: 14,
      bearing: 0, pitch: 0, maxPitch: 0, dragRotate: false, touchPitch: false, attributionControl: credit ? { compact: true, customAttribution: credit } : { compact: true },
    });
    startWithCreditsClosed(map);
    map.touchZoomRotate.disableRotation(); map.keyboard.disable(); mapRef.current = map;
    userInteractedRef.current = false;
    const onLoad = () => { map.resize(); setMapError(false); setMapReady(true); };
    const onError = () => setMapError(true);
    const onInteraction = (event: { originalEvent?: unknown }) => { if (event.originalEvent) userInteractedRef.current = true; };
    map.on("load", onLoad); map.on("error", onError); map.on("dragstart", onInteraction); map.on("zoomstart", onInteraction);
    const resize = new ResizeObserver(() => map.resize()); resize.observe(container);
    return () => { resize.disconnect(); map.off("load", onLoad); map.off("error", onError); map.off("dragstart", onInteraction); map.off("zoomstart", onInteraction); map.remove(); if (mapRef.current === map) mapRef.current = null; canvas.remove(); canvasRef.current = null; setMapReady(false); };
  }, [west, south, east, north, retryToken, credit]);

  // Notes along the bottom stay above the map credits while they are open, however they wrap.
  useEffect(() => {
    const container = containerRef.current;
    const host = container?.parentElement;
    const credits = container?.querySelector<HTMLElement>(".maplibregl-ctrl-bottom-right");
    if (!container || !host || !credits) return;
    const update = () => {
      const box = (credits.querySelector<HTMLElement>(".maplibregl-ctrl-attrib") ?? credits).getBoundingClientRect();
      // No credits drawn (none yet, or a style without any): nothing to clear.
      if (!box.height) { host.style.removeProperty("--map-credits-clearance"); return; }
      const clearance = Math.min(container.clientHeight / 2, container.getBoundingClientRect().bottom - box.top);
      host.style.setProperty("--map-credits-clearance", `${Math.max(0, Math.ceil(clearance))}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(credits);
    observer.observe(container);
    return () => { observer.disconnect(); host.style.removeProperty("--map-credits-clearance"); };
  }, [west, south, east, north, retryToken, credit]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || userInteractedRef.current) return;
    map.resize();
    map.fitBounds(new LngLatBounds([west, south], [east, north]), { padding: fitPadding(map.getContainer()), maxZoom: FIT_MAX_ZOOM, duration: 0 });
  }, [east, fitFrame, mapReady, north, south, west]);

  const beforeUrl = before?.url;
  const afterUrl = after?.url;
  const overlayBeforeUrl = overlayBefore?.url;
  const overlayAfterUrl = overlayAfter?.url;
  useEffect(() => {
    let active = true;
    const urls = new Set([beforeUrl, afterUrl, overlayBeforeUrl, overlayAfterUrl].filter((url): url is string => Boolean(url)));
    setImageError(false);
    setDrawnReady(false);
    setDrawFailed(false);
    setImages((current) => Object.fromEntries(Object.entries(current).filter(([url]) => urls.has(url))));
    if (urls.size) {
      void Promise.all(Array.from(urls, async (url) => [url, await loadImage(url)] as const))
        .then((entries) => { if (active) setImages(Object.fromEntries(entries)); })
        .catch(() => { if (active) setImageError(true); });
    }
    return () => { active = false; };
  }, [beforeUrl, afterUrl, overlayBeforeUrl, overlayAfterUrl]);

  useEffect(() => {
    const map = mapRef.current;
    const canvas = canvasRef.current;
    if (!map || !canvas || !mapReady) { setDrawnReady(false); return; }
    const current = [before, after, overlayBefore, overlayAfter].filter((layer): layer is SpatialImage => Boolean(layer));
    const drawCurrent = () => {
      const drawn = draw(canvas, map, field, images, before, after, overlayBefore, overlayAfter, change, split);
      setDrawFailed(!drawn);
      setDrawnReady(drawn && current.length > 0 && current.every((layer) => images[layer.url]));
    };
    drawCurrent();
    map.on("move", drawCurrent);
    map.on("resize", drawCurrent);
    return () => { map.off("move", drawCurrent); map.off("resize", drawCurrent); };
  }, [after, before, change, field, images, mapReady, overlayAfter, overlayBefore, split]);

  const imageReady = mapReady && drawnReady;
  // A basemap failure before the map ever loaded means no image can be drawn; a later tile error keeps a drawn image.
  const imageState: SpatialImageState = imageError || drawFailed || (mapError && !mapReady) ? "error" : imageReady ? "ready" : "loading";
  useEffect(() => { onImageStateChange?.(imageState); }, [imageState, onImageStateChange]);
  // Alerts sit beside the role="img" map, not inside it, so assistive technology announces them.
  return <>
    <div ref={containerRef} className={styles.spatialMap} role="img" aria-label={label} data-spatial-extent={extent.join(",")} data-field-id={field.id} data-render-key={renderKey} data-map-ready={mapReady ? "true" : "false"} data-image-ready={imageReady ? "true" : "false"} data-map-error={mapError ? "true" : "false"} />
    {mapError ? <div className={styles.mapError} role="alert"><strong>แผนที่โหลดไม่สำเร็จ</strong><button type="button" onClick={() => { setMapError(false); setMapReady(false); setDrawnReady(false); setRetryToken((value) => value + 1); }}>ลองแผนที่อีกครั้ง</button></div> : null}
    {imageError ? <div className={styles.mapError} role="alert"><strong>โหลดภาพประกอบไม่สำเร็จ</strong><span>ขอบเขตแปลงยังแสดงอยู่บนแผนที่</span></div> : null}
    {!imageError && drawFailed ? <div className={styles.mapError} role="alert"><strong>แสดงภาพบนแผนที่ไม่สำเร็จ</strong><span>ลองโหลดหน้านี้ใหม่</span></div> : null}
  </>;
}
