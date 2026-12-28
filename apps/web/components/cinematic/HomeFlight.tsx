"use client";

import dynamic from "next/dynamic";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AgriScopeWordmark } from "../AgriScopeWordmark";
import { FieldExplore, LandedFieldFrame } from "./FieldExplore";
import { bindHomeFlight, type FlightMode } from "./home-flight-controls";
import styles from "./home-flight.module.css";

const RegistrationForm = dynamic(() => import("../RegistrationForm").then(module => module.RegistrationForm), {
  loading: () => <p role="status">กำลังเปิดแบบฟอร์ม…</p>,
});

const mediaRoot = "/cinematic/home-flight";
const portraitQuery = "(max-aspect-ratio: 1/1)";
const chapters = [
  { start: 0, name: "earth", title: "จากอวกาศถึงแปลงนา", description: "เลื่อนดูว่าภาพดาวเทียมสองวันช่วยให้เห็นความเปลี่ยนแปลงในแปลงได้อย่างไร" },
  { start: .095, name: "spacecraft", title: "ดาวเทียมสำรวจโลก", description: "เมื่อดาวเทียมกลับมาถ่ายภาพพื้นที่เดิม เราก็เทียบภาพคนละวันได้" },
  { start: .38, name: "turn", title: "กล้องหันเข้าหาโลก" },
  { start: .52, name: "orbit", title: "จากขอบฟ้าสู่ผืนดิน" },
  { start: .68, name: "river", title: "ตามสายน้ำไปหาผืนนา" },
  { start: .80, name: "field", title: "ใกล้ถึงแปลงริมคลอง" },
  { start: .90, name: "landed", title: "แปลงนาริมคลอง" },
] as const;

function FlightStill({ field = false }: { field?: boolean }) {
  const name = field ? "field" : "earth";
  return <picture>
    <source media={field ? portraitQuery : "(max-aspect-ratio: 3/5)"} srcSet={mediaRoot + "/" + name + "-portrait.jpg"} />
    {!field && <source media="(max-aspect-ratio: 23/25)" srcSet={mediaRoot + "/earth-tablet.jpg"} />}
    <img src={mediaRoot + "/" + name + "-desktop.jpg"} alt={field ? "ภาพจำลองผืนนาริมทางน้ำ" : "โลกเมื่อมองจากวงโคจร"}
      data-orbit-poster={!field || undefined} loading={field ? "lazy" : "eager"} fetchPriority={field ? "auto" : "high"} />
  </picture>;
}

export function HomeFlight({ evidence }: { evidence: ReactNode }) {
  const journey = useRef<HTMLElement>(null);
  const flight = useRef<HTMLCanvasElement>(null);
  const results = useRef<HTMLElement>(null);
  const signup = useRef<HTMLDialogElement>(null);
  const returnScroll = useRef({ y: 0, height: 0, url: "" });
  const closingSignup = useRef(false);
  const pendingRestore = useRef<AbortController | null>(null);
  const signupTrigger = useRef<HTMLAnchorElement>(null);
  const [signupOpen, setSignupOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [atField, setAtField] = useState(false);
  const [mode, setMode] = useState<FlightMode | "initial">("initial");
  const [chapter, setChapter] = useState<(typeof chapters)[number]>(chapters[0]);

  useLayoutEffect(() => {
    if (!journey.current || !flight.current || !results.current) return;
    return bindHomeFlight(journey.current, flight.current, results.current, (progress) => {
      // The camera settles at .90. Give the field its own beat before the invitation.
      setAtField(progress >= .94);
      setChapter(chapters.reduce((current, next) => progress >= next.start ? next : current, chapters[0]));
    }, setMode);
  }, []);

  useLayoutEffect(() => {
    const panel = signup.current;
    const viewport = window.visualViewport;
    if (!signupOpen || !panel || !viewport) return;
    const fitKeyboard = () => {
      // iOS can pan the visual viewport while keeping the layout viewport full height.
      if (viewport.scale === 1 && viewport.height < window.innerHeight - 1) {
        panel.style.setProperty("--keyboard-height", viewport.height + "px");
        panel.style.setProperty("--keyboard-inset", Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + "px");
      } else {
        panel.style.removeProperty("--keyboard-height");
        panel.style.removeProperty("--keyboard-inset");
      }
    };
    fitKeyboard();
    viewport.addEventListener("resize", fitKeyboard);
    viewport.addEventListener("scroll", fitKeyboard);
    return () => {
      viewport.removeEventListener("resize", fitKeyboard);
      viewport.removeEventListener("scroll", fitKeyboard);
      panel.style.removeProperty("--keyboard-height");
      panel.style.removeProperty("--keyboard-inset");
    };
  }, [signupOpen]);

  useLayoutEffect(() => () => pendingRestore.current?.abort(), []);

  function showSignup(position: { y: number; height: number }) {
    const panel = signup.current;
    if (!panel?.showModal || panel.open) return;
    pendingRestore.current?.abort();
    returnScroll.current = { ...position, url: location.href };
    window.scrollTo({ top: position.y, behavior: "instant" });
    panel.showModal();
    setSignupOpen(true);
  }

  useLayoutEffect(() => {
    function followSignupEntry() {
      closingSignup.current = false;
      const position = history.state?.homeSignup;
      if (position && Number.isFinite(position.y) && Number.isFinite(position.height)) {
        showSignup(position);
      } else if (signup.current?.open) {
        if (submitting) {
          // Replace the forward entry while this request finishes. The same
          // form stays mounted and the browser history does not grow.
          history.pushState({ homeSignup: returnScroll.current }, "");
        } else {
          signup.current.close();
          setSignupOpen(false);
        }
      }
    }
    followSignupEntry();
    window.addEventListener("popstate", followSignupEntry);
    return () => window.removeEventListener("popstate", followSignupEntry);
  }, [submitting]);

  function openSignup(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !signup.current?.showModal) return;
    event.preventDefault();
    const position = { y: window.scrollY, height: window.visualViewport?.height ?? window.innerHeight };
    history.pushState({ homeSignup: position }, "");
    showSignup(position);
  }

  function dismissSignup() {
    if (submitting || closingSignup.current) return;
    if (history.state?.homeSignup) {
      closingSignup.current = true;
      history.back();
    } else {
      signup.current?.close();
    }
  }

  function closeSignup() {
    if (signup.current?.open) return;
    setSignupOpen(false);
    const trigger = signupTrigger.current;
    const { y, height, url } = returnScroll.current;
    // The close event can arrive after the reader has already gone back to
    // another section. That section owns the focus and scroll position now.
    if (location.href !== url) return;
    trigger?.focus({ preventScroll: true });
    const restore = () => window.scrollTo({ top: y, behavior: "instant" });
    restore();
    const viewport = window.visualViewport;
    if (!viewport || viewport.height >= height - 1) return;
    // Safari can dismiss the keyboard after closing the dialog and shift the
    // document again. Restore once the original viewport is available.
    const controller = new AbortController();
    pendingRestore.current = controller;
    const options = { signal: controller.signal };
    const cancel = () => controller.abort();
    for (const input of ["pointerdown", "wheel", "keydown", "orientationchange"]) {
      window.addEventListener(input, cancel, { ...options, passive: true });
    }
    viewport.addEventListener("resize", () => {
      if (viewport.height < height - 1) return;
      window.requestAnimationFrame(() => {
        if (!controller.signal.aborted && document.activeElement === trigger) restore();
        cancel();
      });
    }, options);
  }

  const waitingForGround = mode === "ground-loading";
  const groundReadyToContinue = mode === "ground-ready";
  const showGroundShortcut = waitingForGround || groundReadyToContinue;
  const live = mode === "live" || showGroundShortcut;
  const staticMode = mode === "static" || mode === "failed";
  const loading = mode === "loading";
  const showFieldStill = loading && chapter.name === "landed";
  const displayed = live || showFieldStill ? chapter : chapters[0];
  const caption = "description" in displayed ? displayed.description : undefined;
  const showFieldActions = !live || showGroundShortcut || displayed.name === "earth" || (displayed.name === "landed" && atField);
  const storyLink = <a className={styles.fieldLink} href="#explore-field">{showGroundShortcut ? "ข้ามไปดูวิธีติดตามแปลง" : "ดูวิธีติดตามแปลง"} <span aria-hidden="true">↓</span></a>;
  return (
    <main>
      <div className={styles.fieldChapters}>
        <div className={styles.landedBackdrop} aria-hidden="true"><LandedFieldFrame /></div>
        <section ref={journey} id="journey" className={styles.journey} aria-labelledby="home-flight-title"
          data-enhanced={live || undefined} data-static={staticMode || mode === "initial" || undefined} data-loading={loading || undefined}
          data-chapter={displayed.name}>
          <div className={styles.stage}>
            <header className={styles.masthead}>
              <div className={styles.headerInner}>
                <AgriScopeWordmark reverse />
                <nav aria-label="เมนูหลัก">
                  <a href="#results">
                    <span>ดูภาพดาวเทียมจริง</span> <span aria-hidden="true">↓</span>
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
                  <div className={styles.credit}><span className={styles.track} aria-hidden="true" />ภาพจำลอง
                    {loading && <span role="status">กำลังโหลดภาพ…</span>}
                    {waitingForGround && <span role="status">กำลังโหลดภาพพื้นดิน…</span>}
                    {groundReadyToContinue && <span role="status">เลื่อนต่อเพื่อชมแปลงนา</span>}
                  </div>
                  <h1 id="home-flight-title">{displayed.title}</h1>
                  {caption && <p>{caption}</p>}
                  <div className={styles.fieldActions} data-hidden={!showFieldActions || undefined}>
                    {storyLink}
                    {(staticMode || mode === "initial") &&
                      <a className={styles.stillLink} href={mediaRoot + "/field-desktop.jpg"}>ดูภาพนิ่งแปลงนาริมคลอง</a>}
                  </div>
                  {mode === "failed" && <span className={styles.status} role="status">เปิดภาพสามมิติไม่ได้ เลื่อนลงเพื่อดูภาพนิ่งและตัวอย่างได้</span>}
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
        <FieldExplore />
        {/* A direct fragment link can open these native details before hydration. */}
        <details className={styles.archive} suppressHydrationWarning>
          <summary>ดูภาพดาวเทียมที่แม่เหียะ</summary>
          <section ref={results} id="results" className={styles.results} tabIndex={-1} aria-label="ตัวอย่างภาพดาวเทียมที่แม่เหียะ">
            <div id="field" className={styles.resultsInner} tabIndex={-1}>
              {evidence}
              <a className={styles.primary} href="#start-field">เริ่มติดตามแปลงของคุณ <span aria-hidden="true">↓</span></a>
            </div>
          </section>
        </details>
        <section id="start-field" className={styles.ending} aria-labelledby="start-field-title">
          <div className={styles.endingCopy}>
            <div className={styles.credit}>ภาพจำลอง · แปลงนาริมคลอง</div>
            <h2 id="start-field-title" tabIndex={-1}>เริ่มติดตาม<br />แปลงของคุณ</h2>
            <p>วาดขอบแปลง แล้วดูความเปลี่ยนแปลงจากภาพดาวเทียม</p>
            <div className={styles.accountActions}>
              <a ref={signupTrigger} href="/login?mode=register" aria-haspopup="dialog" onClick={openSignup}>สมัครสมาชิก <span aria-hidden="true">→</span></a>
              <a href="/login?mode=login">เข้าสู่ระบบ</a>
            </div>
          </div>
          <div className={styles.endingFoot}>
            <a href="/overview">เกี่ยวกับ AgriScope</a>
          </div>
        </section>
      </div>
      <dialog ref={signup} className={styles.signupDialog} aria-labelledby="signup-title"
        onCancel={event => { event.preventDefault(); dismissSignup(); }}
        onClose={closeSignup}>
        <div className={styles.dialogHeader}>
          <h2 id="signup-title">สมัครสมาชิก</h2>
          <button type="button" className={styles.close} disabled={submitting} aria-label="ปิดหน้าต่างสมัครสมาชิก"
            onClick={dismissSignup}><span aria-hidden="true">×</span></button>
        </div>
        <div className={styles.dialogBody}>
          <p className={styles.dialogIntro}>เมื่อสมัครแล้ว คุณจะวาดขอบแปลงบนแผนที่ได้</p>
          {signupOpen && <RegistrationForm onPendingChange={setSubmitting} replaceOnSuccess />}
        </div>
      </dialog>
    </main>
  );
}
