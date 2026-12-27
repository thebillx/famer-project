import maplibregl, { type Map } from "maplibre-gl";
import type { RefObject } from "react";
import { SHORT_MAP_CREDIT } from "../lib/map-style";
import styles from "./map-credits.module.css";

/** The short credit on the map itself: always readable, never a box or a button. */
export function MapWatermark({ extra, className = "" }: { extra?: string; className?: string }) {
  return <small data-map-watermark className={`${styles.watermark} ${className}`}>{SHORT_MAP_CREDIT}{extra ? ` · ${extra}` : ""}</small>;
}

/** Where the full credits are read; writeFullCredits fills the host. */
export function MapCreditsDetails({ hostRef }: { hostRef: RefObject<HTMLDivElement | null> }) {
  return (
    <details className={styles.credits}>
      <summary>ที่มาของภาพแผนที่</summary>
      <div ref={hostRef} />
    </details>
  );
}

/** MapLibre writes the live style's full credits into the host. Returns the cleanup. */
export function writeFullCredits(map: Map, host: HTMLElement | null, extra?: string) {
  if (!host) return () => undefined;
  const credits = new maplibregl.AttributionControl({ compact: false, customAttribution: extra });
  host.append(credits.onAdd(map));
  return () => credits.onRemove();
}
