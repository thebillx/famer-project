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
  { start: 0, name: "earth", title: "จากโลกถึงแปลงนา", description: "เลื่อนลงเพื่อตามดาวเทียมสำรวจโลก" },
  { start: .15, name: "spacecraft", title: "ดาวเทียมในวงโคจร", description: "แผงรับแสงกางออกสองข้างของตัวดาวเทียม" },
  { start: .38, name: "turn", title: "หันมองโลก", description: "ดาวเทียมค่อย ๆ หมุนให้กล้องสำรวจหันเข้าหาโลก" },
  { start: .52, name: "orbit", title: "มองลงจากวงโคจร", description: "จากขอบฟ้าโค้งของโลก สู่ผืนดินเบื้องล่าง" },
  { start: .68, name: "river", title: "ตามแนวสายน้ำ", description: "จากมุมสูง จะเห็นทางน้ำคดเคี้ยวผ่านพื้นที่เกษตร" },
  { start: .80, name: "field", title: "เข้าใกล้ผืนนา", description: "มุมมองค่อย ๆ ลดระดับลงเข้าหาแปลงริมคลอง" },
  { start: .90, name: "landed", title: "แปลงนาริมคลอง", description: "ติดตามแปลงของคุณด้วยภาพถ่ายดาวเทียม" },
] as const;

function FlightStill({ field = false }: { field?: boolean }) {
  const name = field ? "field" : "earth";
  return <picture>
    <source media={portraitQuery} srcSet={mediaRoot + "/" + name + "-portrait.jpg"} />
    <img src={mediaRoot + "/" + name + "-desktop.jpg"} alt={field ? "ภาพจำลองผืนนาริมทางน้ำ" : "โลกเมื่อมองจากวงโคจร"}
      loading={field ? "lazy" : "eager"} fetchPriority={field ? "auto" : "high"} />
  </picture>;
}

export function HomeFlight({ evidence }: { evidence: ReactNode }) {
  const journey = useRef<HTMLElement>(null);
  const flight = useRef<HTMLCanvasElement>(null);
  const results = useRef<HTMLElement>(null);
  const signup = useRef<HTMLDialogElement>(null);
  const returnScroll = useRef({ y: 0, height: 0 });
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

  function openSignup(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !signup.current?.showModal) return;
    event.preventDefault();
    pendingRestore.current?.abort();
    returnScroll.current = { y: window.scrollY, height: window.visualViewport?.height ?? window.innerHeight };
    signup.current.showModal();
    setSignupOpen(true);
  }

  function closeSignup() {
    setSignupOpen(false);
    const trigger = signupTrigger.current;
    const { y, height } = returnScroll.current;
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

  const live = mode === "live";
  const staticMode = mode === "static" || mode === "failed";
  const loading = mode === "loading";
  const showFieldStill = loading && chapter.name === "landed";
  const displayed = live || showFieldStill ? chapter : chapters[0];
  const storyLink = <a className={styles.fieldLink} href="#explore-field">ดูวิธีติดตามแปลง <span aria-hidden="true">↓</span></a>;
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
                    <p>{(staticMode || mode === "initial") ? "เลื่อนลงเพื่อสำรวจแปลงและภาพดาวเทียมจริง" : displayed.description}</p>}
                  {live && displayed.name === "landed" && atField && storyLink}
                  {(staticMode || mode === "initial") && <div className={styles.fieldActions}>
                    {storyLink}
                    <a className={styles.stillLink} href={mediaRoot + "/field-desktop.jpg"}>ดูภาพนิ่งแปลงนาริมคลอง</a>
                  </div>}
                  {mode === "failed" && <span className={styles.status} role="status">แสดงภาพนิ่งเนื่องจากเปิดฉากสามมิติไม่ได้</span>}
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
        <FieldExplore />
        <details className={styles.archive}>
          <summary>ดูหลักฐานภาพถ่ายดาวเทียมจากแม่เหียะ</summary>
          <section ref={results} id="results" className={styles.results} tabIndex={-1} aria-label="ตัวอย่างแปลงแม่เหียะ">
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
            <p>วาดขอบเขตแปลงของคุณ แล้วใช้ภาพดาวเทียมต่างวันติดตามความเปลี่ยนแปลงในพื้นที่เดิม</p>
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
        onCancel={event => { if (submitting) event.preventDefault(); }}
        onClose={closeSignup}>
        <div className={styles.dialogHeader}>
          <h2 id="signup-title">สมัครสมาชิก</h2>
          <button type="button" className={styles.close} disabled={submitting} aria-label="ปิดหน้าต่างสมัครสมาชิก"
            onClick={() => signup.current?.close()}><span aria-hidden="true">×</span></button>
        </div>
        <div className={styles.dialogBody}>
          <p className={styles.dialogIntro}>สร้างบัญชีเพื่อเริ่มวาดขอบเขตแปลงของคุณ</p>
          {signupOpen && <RegistrationForm onPendingChange={setSubmitting} />}
        </div>
      </dialog>
    </main>
  );
}
