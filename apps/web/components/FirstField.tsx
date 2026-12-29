"use client";

import maplibregl from "maplibre-gl";
import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { FIRST_FIELD_VIEW, mapStyle } from "../lib/map-style";
import { keepMapStill } from "../lib/map-still";
import { buttonClassName } from "./Button";
import { MapCreditsDetails, MapWatermark, writeFullCredits } from "./MapCredits";
import { LogoutButton, MapWorkspaceShell, mapWorkspaceStyles } from "./MapWorkspaceShell";
import { SampleAnswer } from "./SampleAnswer";
import styles from "./first-field.module.css";

/** What a person with no fields sees: why to draw one, and the way to do it. */
export default function FirstField() {
  const mapRef = useRef<HTMLDivElement>(null);
  const liveMapRef = useRef<maplibregl.Map | null>(null);
  const creditsRef = useRef<HTMLDivElement>(null);
  const [mapShown, setMapShown] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (!mapRef.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({ container: mapRef.current, style: mapStyle(), ...FIRST_FIELD_VIEW, interactive: false, attributionControl: false });
    } catch {
      return; // Without WebGL the plain backdrop stays, and everything on the page still works.
    }
    map.on("error", () => {}); // A missing tile only leaves the backdrop plain.
    // Tiles appear one by one, so the credit is there before the first of them.
    const removeCredits = writeFullCredits(map, creditsRef.current);
    setMapShown(true);
    map.once("load", () => {
      liveMapRef.current = map;
      setMapReady(true);
    });
    return () => {
      liveMapRef.current = null;
      removeCredits();
      map.remove();
    };
  }, []);

  const openDrawing = (event: MouseEvent) => {
    // A click that opens another tab leaves this page, and its map, where they are.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (liveMapRef.current) keepMapStill(liveMapRef.current);
  };

  return (
    <MapWorkspaceShell accountLabel={null} showNav={false} skipLabel="ข้ามไปยังเนื้อหา">
      <div className={`${mapWorkspaceStyles.workspace} ${styles.page}`}>
        <div className={styles.map} data-ready={mapReady} aria-hidden="true"><div ref={mapRef} /></div>
        {mapShown ? <MapWatermark /> : null}
        <div className={styles.bar}>
          <span>ยังไม่มีแปลง</span>
          <LogoutButton />
        </div>
        <section className={styles.card} aria-labelledby="first-field-title">
          <div className={styles.words}>
            <h1 id="first-field-title"><span>วาดแปลงแรก</span> <span>แล้วจะรู้ว่าต้องไปดูไหม</span></h1>
            <p>แตะมุมแปลงบนแผนที่ทีละจุด แล้วตั้งชื่อ</p>
          </div>
          <div className={styles.sample}>
            <SampleAnswer loading="eager" />
            <small>ตัวอย่าง</small>
          </div>
          <Link href="/farms/new" onClick={openDrawing} className={buttonClassName({ size: "lg", className: styles.action })}>วาดแปลงแรก</Link>
          <div className={styles.credits} hidden={!mapShown}><MapCreditsDetails hostRef={creditsRef} /></div>
        </section>
      </div>
    </MapWorkspaceShell>
  );
}
