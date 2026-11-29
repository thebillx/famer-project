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

export function HomeFlight({ evidence, children }: { evidence: ReactNode; children: ReactNode }) {
  const journey = useRef<HTMLElement>(null);
  const flight = useRef<HTMLCanvasElement>(null);
  const results = useRef<HTMLElement>(null);
  const signup = useRef<HTMLDialogElement>(null);
  const returnScroll = useRef(0);
  const signupTrigger = useRef<HTMLElement>(null);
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

  function openSignup(trigger: HTMLElement) {
    if (!signup.current?.showModal) {
      window.location.assign("/login?mode=register");
      return;
    }
    returnScroll.current = window.scrollY;
    signupTrigger.current = trigger;
    signup.current.showModal();
    if (journey.current?.contains(trigger)) journey.current.scrollIntoView({ block: "start", behavior: "instant" });
    setSignupOpen(true);
  }

  function openFromLink(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openSignup(event.currentTarget);
  }

  const live = mode === "live";
  const staticMode = mode === "static" || mode === "failed";
  const loading = mode === "loading";
  const showFieldStill = (loading && chapter.name === "landed") || (staticMode && signupOpen);
  const displayed = live || showFieldStill ? chapter : chapters[0];
  const stillActions = (
    <div className={styles.fieldActions}>
      <a className={styles.signupAction} data-signup-trigger href="/login?mode=register" onClick={openFromLink}>สมัครสมาชิก <span aria-hidden="true">→</span></a>
      <a className={styles.stillLink} href={mediaRoot + "/field-desktop.jpg"}>ดูภาพนิ่งแปลงนาริมคลอง</a>
    </div>
  );
  return (
    <main>
      <div className={styles.fieldChapters}>
        <div className={styles.landedBackdrop} aria-hidden="true"><LandedFieldFrame /></div>
        <section ref={journey} id="journey" className={styles.journey} aria-labelledby="home-flight-title"
          data-enhanced={live || undefined} data-static={staticMode || mode === "initial" || undefined} data-loading={loading || undefined}
          data-chapter={displayed.name} data-registering={signupOpen || undefined}>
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
            {signupOpen && <span className={styles.signupCredit}>ภาพจำลอง</span>}
            <div id="main-content" className={styles.stageContent} tabIndex={-1} role="group" aria-labelledby="home-flight-title">
              <figure id="viewer" className={styles.viewer}>
                <FlightStill field={showFieldStill} />
                <canvas ref={flight} id="flight" aria-hidden="true" />
                <figcaption className={styles.overlay}>
                  <div className={styles.credit}><span className={styles.track} aria-hidden="true" />ภาพจำลอง</div>
                  <h1 id="home-flight-title">{displayed.title}</h1>
                  {loading ? <p role="status">กำลังโหลดฉากสำรวจ</p> :
                    <p>{(staticMode || mode === "initial") ? "เลื่อนลงเพื่อสำรวจแปลงและภาพดาวเทียมจริง" : displayed.description}</p>}
                  {live && displayed.name === "landed" && (
                    <div className={styles.fieldActions} style={{ visibility: atField ? "visible" : "hidden" }}>
                      <button type="button" className={styles.signupAction} data-signup-trigger aria-haspopup="dialog" onClick={event => openSignup(event.currentTarget)}>
                        สมัครสมาชิก <span aria-hidden="true">→</span>
                      </button>
                      <a className={styles.fieldLink} href="#explore-field">ดูตัวเลือกสำหรับแปลง <span aria-hidden="true">↓</span></a>
                    </div>
                  )}
                  {staticMode ? stillActions : mode === "initial" ? <noscript>{stillActions}</noscript> : null}
                  {mode === "failed" && <span className={styles.status} role="status">แสดงภาพนิ่งเนื่องจากเปิดฉากสามมิติไม่ได้</span>}
                </figcaption>
              </figure>
            </div>
          </div>
        </section>
        <FieldExplore onRegister={openFromLink} />
      </div>
      <dialog ref={signup} className={styles.signupDialog} aria-labelledby="signup-title"
        onCancel={event => { if (submitting) event.preventDefault(); }}
        onClose={() => {
          setSignupOpen(false);
          window.scrollTo({ top: returnScroll.current, behavior: "instant" });
          const trigger = signupTrigger.current?.isConnected ? signupTrigger.current : journey.current?.querySelector<HTMLElement>("[data-signup-trigger]");
          trigger?.focus({ preventScroll: true });
        }}>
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
