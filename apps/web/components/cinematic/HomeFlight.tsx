"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AgriScopeWordmark } from "../AgriScopeWordmark";
import styles from "./home-flight.module.css";

const mediaRoot = "/cinematic/home-flight";
const portraitQuery = "(max-aspect-ratio: 1/1)";
const frameSeconds = 1 / 24;
const reloadScrollKey = "agriscope.home-flight.scroll-y";

function FlightPoster() {
  return (
    <picture>
      <source media={portraitQuery} srcSet={`${mediaRoot}/earth-portrait.jpg`} />
      <img src={`${mediaRoot}/earth-desktop.jpg`} alt="โลกเมื่อมองจากวงโคจร" fetchPriority="high" />
    </picture>
  );
}

function bindScrollToFilm(section: HTMLElement, stage: HTMLDivElement, player: HTMLVideoElement, reportFailure: () => void) {
  const portrait = window.matchMedia(portraitQuery);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const staticRequested = new URLSearchParams(window.location.search).get("motion") === "reduce";
  const supported = Boolean(player.canPlayType('video/mp4; codecs="avc1.64001f"'));
  let failed = false;
  let request = 0;
  let loadingTimer: number | undefined;

  const evidenceAnchor = () => {
    const hash = window.location.hash;
    return hash === "#results" || hash === "#field" ? document.getElementById(hash.slice(1)) : null;
  };

  function releaseSource() {
    window.clearTimeout(loadingTimer);
    player.hidden = true;
    if (player.hasAttribute("src")) {
      player.removeAttribute("src");
      player.load();
    }
  }

  function configureMotion(preserveReadingPosition = true) {
    const enabled = supported && !staticRequested && !reduced.matches && !failed;
    const before = section.getBoundingClientRect();
    if (enabled) {
      delete section.dataset.static;
      section.dataset.enhanced = "true";
      schedule();
    } else {
      delete section.dataset.enhanced;
      section.dataset.static = "true";
      releaseSource();
      section.style.removeProperty("--flight-progress");
    }
    if (!preserveReadingPosition) return;
    const after = section.getBoundingClientRect();
    if (before.bottom <= 0 && after.bottom !== before.bottom) {
      // Keep the same evidence visible when the motion preference changes below the film.
      window.scrollBy(0, after.bottom - before.bottom);
    } else if (!enabled && before.bottom > 0 && after.bottom < 0) {
      document.getElementById("results")?.scrollIntoView();
    }
  }

  function fail() {
    if (!player.hasAttribute("src")) return;
    failed = true;
    reportFailure();
    configureMotion();
  }

  function showFrame() {
    if (player.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || player.seeking) return;
    window.clearTimeout(loadingTimer);
    player.hidden = false;
  }

  function sync() {
    request = 0;
    if (!section.hasAttribute("data-enhanced")) return;
    const bounds = section.getBoundingClientRect();
    const travel = Math.max(1, bounds.height - stage.offsetHeight);
    const progress = Math.max(0, Math.min(1, -bounds.top / travel));
    section.style.setProperty("--flight-progress", String(progress));

    const source = `${mediaRoot}/beam-${portrait.matches ? "portrait" : "desktop"}.mp4`;
    if (player.getAttribute("src") !== source) {
      if (player.hasAttribute("src")) releaseSource();
      // Jumping straight to the evidence should cost no video download.
      if (progress === 0 || bounds.bottom <= 1) return;
      player.preload = "auto";
      player.src = source;
      player.load();
      // Some mobile data-saving modes leave a paused video waiting indefinitely.
      loadingTimer = window.setTimeout(fail, 12000);
      return;
    }

    if (player.seeking || !Number.isFinite(player.duration) || player.duration <= 0) return;
    const frames = Math.round(player.duration / frameSeconds);
    const frame = Math.min(frames - 1, Math.floor(progress * frames));
    if (Math.floor(player.currentTime / frameSeconds) !== frame) {
      player.currentTime = (frame + 0.5) * frameSeconds;
    } else {
      showFrame();
    }
  }

  function schedule() {
    if (!request) request = window.requestAnimationFrame(sync);
  }

  function onSeeked() {
    showFrame();
    schedule();
  }

  function rememberScroll() {
    // The compact server-rendered page may be too short for native reload restoration.
    try {
      if (section.dataset.enhanced) sessionStorage.setItem(reloadScrollKey, String(window.scrollY));
      else sessionStorage.removeItem(reloadScrollKey);
    } catch { /* Storage can be unavailable in private browsing. */ }
  }

  function reloadScroll() {
    try {
      const saved = sessionStorage.getItem(reloadScrollKey);
      if (saved !== null && Number.isFinite(Number(saved))) return Number(saved);
    } catch { /* Fall back to the browser's restored position. */ }
    return null;
  }

  const onMotionChange = () => configureMotion();
  player.addEventListener("loadedmetadata", schedule);
  player.addEventListener("loadeddata", schedule);
  player.addEventListener("seeked", onSeeked);
  player.addEventListener("error", fail);
  portrait.addEventListener("change", schedule);
  reduced.addEventListener("change", onMotionChange);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", schedule);
  window.addEventListener("pagehide", rememberScroll);
  const initialScroll = window.scrollY;
  configureMotion(false);

  // A fragment may already have been positioned against the short server-rendered layout.
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const target = evidenceAnchor();
  const saved = navigation?.type === "reload" && section.dataset.enhanced ? reloadScroll() : null;
  if (target && saved === null) {
    target.scrollIntoView();
    target.focus({ preventScroll: true });
  } else if (window.scrollY !== (saved ?? initialScroll)) {
    window.scrollTo(0, saved ?? initialScroll);
  }

  return () => {
    window.cancelAnimationFrame(request);
    player.removeEventListener("loadedmetadata", schedule);
    player.removeEventListener("loadeddata", schedule);
    player.removeEventListener("seeked", onSeeked);
    player.removeEventListener("error", fail);
    portrait.removeEventListener("change", schedule);
    reduced.removeEventListener("change", onMotionChange);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("pageshow", schedule);
    window.removeEventListener("pagehide", rememberScroll);
    releaseSource();
  };
}

export function HomeFlight({ evidence, children }: { evidence: ReactNode; children: ReactNode }) {
  const journey = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [mediaFailed, setMediaFailed] = useState(false);

  useLayoutEffect(() => {
    const section = journey.current;
    const screen = stage.current;
    const player = video.current;
    if (!section || !screen || !player) return;

    return bindScrollToFilm(section, screen, player, () => setMediaFailed(true));
  }, []);

  return (
    <main>
      <section ref={journey} id="journey" className={styles.journey} aria-labelledby="home-flight-title">
        <div ref={stage} className={styles.stage}>
          <header className={styles.masthead}>
            <div className={`${styles.shell} ${styles.headerInner}`}>
              <AgriScopeWordmark />
              <nav aria-label="เมนูหลัก">
                <a href="#results">ข้ามไปดูแปลงตัวอย่าง <span aria-hidden="true">↓</span></a>
                <a href="/login?mode=login">เข้าสู่ระบบ</a>
              </nav>
            </div>
          </header>
          <div id="main-content" className={styles.stageContent} tabIndex={-1} role="group" aria-labelledby="home-flight-title">
            <figure id="viewer" className={styles.viewer}>
              <FlightPoster />
              <video ref={video} id="flight" muted playsInline preload="none" hidden
                aria-hidden="true" tabIndex={-1} disablePictureInPicture disableRemotePlayback />
              <figcaption className={styles.filmCredit}>ลำแสงและแปลงนาเป็นภาพจำลอง</figcaption>
            </figure>
            <div className={styles.overlay}>
              <h1 id="home-flight-title">จากโลกถึงแปลงนา</h1>
              <p className={styles.prompt}>เลื่อนลงเพื่อตามดาวเทียมไปยังแปลงนา</p>
            </div>
          </div>
        </div>
      </section>
      <section id="results" className={styles.results} tabIndex={-1} aria-label="ตัวอย่างแปลงแม่เหียะ">
        <div id="field" className={styles.resultsInner} tabIndex={-1}>
          {evidence}
          <a className={styles.primary} href="/login">เริ่มติดตามแปลงของคุณ <span aria-hidden="true">→</span></a>
          <p className={styles.notice}>ภาพแม่เหียะมาจากดาวเทียม Sentinel-2B ซึ่งวัดแสงอาทิตย์ที่สะท้อนจากพื้นผิว</p>
          {mediaFailed && <p className={styles.notice} role="status">เปิดคลิปไม่ได้ คุณยังดูภาพดาวเทียมแม่เหียะทั้งสองวันได้</p>}
          <noscript><a className={styles.textLink} href={`${mediaRoot}/beam-desktop.mp4`}>เปิดคลิปจากโลกถึงแปลงนา</a></noscript>
        </div>
      </section>
      {children}
    </main>
  );
}
