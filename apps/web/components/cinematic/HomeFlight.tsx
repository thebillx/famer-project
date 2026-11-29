"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import styles from "./home-flight.module.css";

const mediaRoot = "/cinematic/home-flight";
const portraitQuery = "(max-width: 680px)";
type View = "orbit" | "flight" | "landed" | "field";
type FocusRequest = { target: "video" | "results"; scroll?: boolean };

function FlightPoster({ field }: { field: boolean }) {
  const image = field ? "field" : "earth";
  return (
    <picture>
      <source media={portraitQuery} srcSet={`${mediaRoot}/${image}-portrait.jpg`} />
      <img src={`${mediaRoot}/${image}-desktop.jpg`} alt={field ? "ภาพประกอบแปลงนาริมคลอง" : "โลกจากวงโคจร ก่อนกล้องเคลื่อนไปหาดาวเทียม"} />
    </picture>
  );
}

export function HomeFlight({ evidence, children }: { evidence: ReactNode; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("orbit");
  const [notice, setNotice] = useState("");
  const [needsGesture, setNeedsGesture] = useState(false);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const results = useRef<HTMLElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const field = view === "field" || view === "landed";
  const showResults = field || needsGesture;

  useLayoutEffect(() => {
    if (!focusRequest) return;
    const element = focusRequest.target === "results" ? results.current : video.current;
    if (!element || element.hidden) return;
    element.focus({ preventScroll: true });
    if (focusRequest.scroll) element.scrollIntoView({ block: "nearest" });
  }, [focusRequest]);

  const showField = useCallback((options: { ended?: boolean; focus?: boolean; scroll?: boolean; notice?: string } = {}) => {
    generation.current++;
    const player = video.current;
    const moveFocus = options.focus ?? player === document.activeElement;
    if (player && !options.ended && player.hasAttribute("src")) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    setView(options.ended ? "landed" : "field");
    setNeedsGesture(false);
    setNotice(options.notice ?? "");
    setFocusRequest(moveFocus ? { target: "results", scroll: options.scroll } : null);
  }, []);

  const mediaFailed = useCallback(() => {
    showField({ notice: "เปิดคลิปไม่ได้ คุณยังดูตัวอย่างข้อมูลแปลงแม่เหียะได้" });
  }, [showField]);

  const startFlight = useCallback((time = 0, play = true) => {
    const player = video.current;
    if (!player) return;
    const ticket = ++generation.current;
    const orientation = window.matchMedia(portraitQuery).matches ? "portrait" : "desktop";
    const source = `${mediaRoot}/beam-${orientation}.mp4`;
    setView("flight");
    setNeedsGesture(false);
    setNotice("");
    player.preload = "auto";
    if (player.getAttribute("src") !== source || player.error) {
      player.src = source;
      player.load();
    }
    player.currentTime = time;
    if (play) {
      void player.play().catch((error: DOMException) => {
        if (ticket !== generation.current || error.name === "AbortError") return;
        if (error.name === "NotAllowedError") {
          setNeedsGesture(true);
          setNotice("กดเล่นที่ตัววิดีโอเพื่อเดินทางต่อ หรือดูข้อมูลแปลงแม่เหียะ");
        } else {
          mediaFailed();
        }
      });
    }
  }, [mediaFailed]);

  useEffect(() => {
    const portrait = window.matchMedia(portraitQuery);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onResize = () => {
      const player = video.current;
      if (!player) return;
      if (viewer.current?.dataset.state === "flight") startFlight(player.currentTime, !player.paused);
      else if (player.ended) showField();
    };
    const onMotionChange = () => { if (reduced.matches) showField(); };
    const hasFieldAnchor = () => ["#results", "#field"].includes(window.location.hash);
    const onHashChange = () => {
      if (hasFieldAnchor()) showField({ focus: true, scroll: true });
    };
    if (hasFieldAnchor()) onHashChange();
    else if (new URLSearchParams(window.location.search).get("motion") === "reduce") showField();
    else onMotionChange();
    setReady(true);
    portrait.addEventListener("change", onResize);
    reduced.addEventListener("change", onMotionChange);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      generation.current++;
      portrait.removeEventListener("change", onResize);
      reduced.removeEventListener("change", onMotionChange);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [showField, startFlight]);

  function handleEnd() {
    const bounds = viewer.current?.getBoundingClientRect();
    const inViewport = bounds && bounds.bottom > 0 && bounds.top < window.innerHeight;
    const watching = Boolean(inViewport && (document.activeElement === video.current || document.activeElement === document.body));
    showField({ ended: true, focus: watching, scroll: watching && window.matchMedia(portraitQuery).matches });
  }

  return (
    <>
      <header className={styles.masthead}>
        <div className={`${styles.shell} ${styles.headerInner}`}>
          <span className={styles.brand} lang="en"><span className={styles.brandMark} aria-hidden="true" />AgriScope</span>
          <nav aria-label="เมนูหลัก">
            <a href="#results" onClick={(event) => { event.preventDefault(); showField({ focus: true, scroll: true }); }}>
              {showResults ? "ดูผลเปรียบเทียบ" : "ข้ามไปดูแปลงตัวอย่าง"} <span aria-hidden="true">↓</span>
            </a>
            <a href="/login?mode=login">เข้าสู่ระบบ</a>
          </nav>
        </div>
      </header>
      <main id="main-content" tabIndex={-1}>
        <section className={`${styles.shell} ${styles.journey}`} aria-labelledby="home-flight-title">
          <h1 id="home-flight-title">จากโลกถึงแปลงนา</h1>
          <div className={styles.spread}>
            <figure>
              <div ref={viewer} id="viewer" className={styles.viewer} data-state={field ? "field" : view} data-compact={field}>
                <div className={styles.frame}>
                  <FlightPoster field={field} />
                  <video ref={video} id="flight" muted playsInline preload="none" controls={view === "flight"}
                    hidden={view !== "flight" && view !== "landed"} tabIndex={view === "flight" ? 0 : -1}
                    aria-label="เส้นทางจากโลก ผ่านเครื่องมือของดาวเทียม แล้วตามแสงไปถึงแปลงนา"
                    onEnded={handleEnd}
                    onPlay={() => {
                      setNeedsGesture(false);
                      setNotice("");
                    }}
                    onError={() => { if (video.current?.error) mediaFailed(); }} />
                </div>
                {ready && view !== "flight" && (
                  <button className={styles.play} type="button" aria-controls="flight" onClick={() => {
                    startFlight();
                    setFocusRequest({ target: "video" });
                  }}>
                    <span aria-hidden="true">▶</span>{field ? "เล่นเที่ยวบินอีกครั้ง" : "เล่นเที่ยวบิน"}
                  </button>
                )}
              </div>
              <figcaption className={styles.caption}>
                <span>{field ? "แปลงนาในภาพยนตร์เป็นภาพจำลอง ส่วนข้อมูลดาวเทียมมาจากตัวอย่างที่แม่เหียะ" : "ลำแสงแสดงแนวการสำรวจในภาพจำลอง"}</span>
                {!field && <span aria-label="17 วินาที">0:17</span>}
              </figcaption>
              <noscript><a className={styles.textLink} href={`${mediaRoot}/beam-desktop.mp4`}>เปิดคลิปจากโลกถึงแปลงนา</a></noscript>
            </figure>
            <div>
              {!showResults && <section className={styles.readout} aria-labelledby="guide-heading">
                <h2 id="guide-heading">ตามแสงจากดาวเทียม</h2>
                <p>กล้องจะผ่านเครื่องมือสำรวจ แล้วตามแนวแสงลงไปถึงแปลงนาริมคลอง</p>
                <p className={styles.optics}>ในภารกิจจริง Sentinel-2 วัดแสงอาทิตย์ที่สะท้อนจากพื้นผิว</p>
              </section>}
              <section ref={results} hidden={ready && !showResults} className={styles.readout} id="results" tabIndex={-1} aria-label="ตัวอย่างแปลงแม่เหียะ">
                {evidence}
                <a className={styles.primary} href="/login">เริ่มติดตามแปลงของคุณ <span aria-hidden="true">→</span></a>
              </section>
              <p className={styles.notice} role="status">{notice}</p>
            </div>
          </div>
        </section>
        {children}
      </main>
    </>
  );
}
