"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AgriScopeWordmark } from "../AgriScopeWordmark";
import { bindHomeFlight, type FlightMode } from "./home-flight-controls";
import styles from "./home-flight.module.css";

const mediaRoot = "/cinematic/home-flight";
const portraitQuery = "(max-aspect-ratio: 1/1)";
const chapters = [
  { start: 0, name: "earth", title: "จากโลกถึงแปลงนา", description: "เลื่อนลงเพื่อตามดาวเทียมสำรวจโลก" },
  { start: .15, name: "spacecraft", title: "ดาวเทียมในวงโคจร", description: "แผงรับแสงกางออกสองข้างของตัวดาวเทียม" },
  { start: .38, name: "turn", title: "หันมองโลก", description: "ดาวเทียมค่อย ๆ หมุนให้กล้องสำรวจหันเข้าหาโลก" },
  { start: .52, name: "orbit", title: "มองลงจากวงโคจร", description: "จากขอบฟ้าโค้งของโลก สู่ผืนดินเบื้องล่าง" },
  { start: .68, name: "river", title: "ตามแนวสายน้ำ", description: "จากมุมสูง จะเห็นทางน้ำคดเคี้ยวผ่านพื้นที่เกษตร" },
  { start: .80, name: "field", title: "เข้าใกล้ผืนนา", description: "มุมมองค่อย ๆ ลดระดับลงเข้าหาแปลงริมคลอง" },
  { start: .90, name: "landed", title: "แปลงนาริมคลอง", description: "เลื่อนต่อเพื่อดูภาพดาวเทียมจริงที่แม่เหียะ" },
] as const;

function FlightStill({ field = false }: { field?: boolean }) {
  const name = field ? "field" : "earth";
  return <picture>
    <source media={portraitQuery} srcSet={mediaRoot + "/" + name + "-portrait.jpg"} />
    <img src={mediaRoot + "/" + name + "-desktop.jpg"} alt={field ? "ภาพจำลองผืนนาริมทางน้ำ" : "โลกเมื่อมองจากวงโคจร"}
      loading={field ? "lazy" : "eager"} fetchPriority={field ? "auto" : "high"} />
  </picture>;
}

export function HomeFlight({ evidence, children }: { evidence: ReactNode; children: ReactNode }) {
  const journey = useRef<HTMLElement>(null);
  const flight = useRef<HTMLCanvasElement>(null);
  const results = useRef<HTMLElement>(null);
  const [mode, setMode] = useState<FlightMode>("static");
  const [chapter, setChapter] = useState<(typeof chapters)[number]>(chapters[0]);

  useLayoutEffect(() => {
    if (!journey.current || !flight.current || !results.current) return;
    return bindHomeFlight(journey.current, flight.current, results.current, (progress) => {
      setChapter(chapters.reduce((current, next) => progress >= next.start ? next : current, chapters[0]));
    }, setMode);
  }, []);

  const live = mode === "live";
  const staticMode = mode === "static" || mode === "failed";
  const loading = mode === "loading";
  const showFieldStill = loading && chapter.name === "landed";
  const displayed = live || showFieldStill ? chapter : chapters[0];
  return (
    <main>
      <section ref={journey} id="journey" className={styles.journey} aria-labelledby="home-flight-title"
        data-enhanced={live || undefined} data-static={staticMode || undefined} data-loading={loading || undefined}
        data-chapter={displayed.name}>
        <div className={styles.stage}>
          <header className={styles.masthead}>
            <div className={styles.headerInner}>
              <AgriScopeWordmark reverse />
              <nav aria-label="เมนูหลัก">
                <a href="#results" aria-label="ข้ามไปดูแปลงตัวอย่าง">
                  <span><span className={styles.skipPrefix}>ข้ามไป</span>ดูแปลงตัวอย่าง</span> <span aria-hidden="true">↓</span>
                </a>
                <a href="/login?mode=login">เข้าสู่ระบบ</a>
              </nav>
            </div>
          </header>
          <div id="main-content" className={styles.stageContent} tabIndex={-1} role="group" aria-labelledby="home-flight-title">
            <figure id="viewer" className={styles.viewer}>
              <FlightStill field={showFieldStill} />
              <canvas ref={flight} id="flight" aria-hidden="true" />
              <figcaption className={styles.overlay}>
                <div className={styles.credit}><span className={styles.track} aria-hidden="true" />ภาพจำลอง</div>
                <h1 id="home-flight-title">{displayed.title}</h1>
                {loading ? <p role="status">กำลังโหลดฉากสำรวจ</p> :
                  <p>{staticMode ? "เลื่อนลงเพื่อดูภาพดาวเทียมจริงที่แม่เหียะ" : displayed.description}</p>}
                {staticMode && <a className={styles.stillLink} href={mediaRoot + "/field-desktop.jpg"}>ดูภาพนิ่งแปลงนาริมคลอง</a>}
                {mode === "failed" && <span className={styles.status} role="status">แสดงภาพนิ่งเนื่องจากเปิดฉากสามมิติไม่ได้</span>}
              </figcaption>
            </figure>
          </div>
        </div>
      </section>
      <section ref={results} id="results" className={styles.results} tabIndex={-1} aria-label="ตัวอย่างแปลงแม่เหียะ">
        <div id="field" className={styles.resultsInner} tabIndex={-1}>
          {evidence}
          <a className={styles.primary} href="/login">เริ่มติดตามแปลงของคุณ <span aria-hidden="true">→</span></a>
          <p className={styles.notice}>ภาพแม่เหียะมาจากดาวเทียม Sentinel-2B ซึ่งวัดแสงอาทิตย์ที่สะท้อนจากพื้นผิว</p>
        </div>
      </section>
      {children}
    </main>
  );
}
