"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import archive from "../../public/product/mae-hia/manifest.json";
import { MaeHiaWindowImage } from "../MaeHiaEvidence";
import { scrollGlide } from "./scroll-glide";
import styles from "./field-explore.module.css";

const cards = [
  {
    id: "your-field",
    label: "แปลงตัวอย่าง · ภาพจำลอง",
    title: "วาดขอบแปลงบนแผนที่",
    description: "แตะมุมแปลงทีละจุดให้เส้นล้อมรอบแปลง แล้วตั้งชื่อ",
  },
  {
    id: "mae-hia-archive",
    label: "ตัวอย่างพื้นที่จริงอีกแห่ง · แม่เหียะ เชียงใหม่",
    title: "เทียบภาพที่ถ่ายห่างกัน 10 วัน",
    description: "ลองดูในกรอบสีทองของทั้งสองภาพ เพื่อเทียบบริเวณเดียวกัน",
    action: "ดูภาพทั้งสองวัน",
    href: "#results",
  },
  {
    id: "visit-answer",
    label: "แปลงตัวอย่าง · ภาพจำลอง",
    title: "รู้ว่าต้องไปดูแปลงไหม",
    description: "ถ้ามีส่วนที่เขียวน้อยลง จะบอกว่าให้ไปดูด้านไหน ส่วนสาเหตุต้องไปดูด้วยตาเอง",
    action: "ดูวิธีวัดความเขียว",
    href: "#field-reading",
  },
] as const;

const formatDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dates = archive.observations.map(observation => formatDate.format(new Date(observation.date)));

export function LandedFieldFrame({ alt = "" }: { alt?: string }) {
  return <picture>
    <source media="(max-aspect-ratio: 1/1)" srcSet="/cinematic/home-flight/landed-portrait.webp" />
    <img src="/cinematic/home-flight/landed-wide.webp" width={1440} height={900} loading="lazy" alt={alt} />
  </picture>;
}

function ArchivePhotos() {
  return <div className={styles.diptych}>
    {archive.observations.map((observation, index) => <figure key={observation.date}>
      <MaeHiaWindowImage observation={observation} />
      <figcaption><time dateTime={observation.date}>{dates[index]}</time></figcaption>
    </figure>)}
  </div>;
}

function FieldPhoto({ alt }: { alt: string }) {
  return <img className={styles.fieldPhoto} src="/product/sample-field.webp" width={502} height={365} loading="lazy" alt={alt} />;
}

/** The same answer the signed-in map gives, on the simulated field. */
function VisitAnswer() {
  return <>
    <FieldPhoto alt="ภาพจำลองแปลงนา ส่วนด้านเหนือของแปลงระบายสีส้ม" />
    <svg className={styles.changed} viewBox="0 0 502 365" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <polygon points="125,134 322,51 464,119 445,165 143,165" />
    </svg>
    <div className={styles.answer}>
      <strong>ไปดูด้านเหนือของแปลง</strong>
      <span>ส่วนสีส้มเขียวน้อยลง ประมาณครึ่งแปลง</span>
    </div>
  </>;
}

// These move the page themselves, so the cards follow without a glide.
const directInputs = ["keydown", "pointerdown", "touchstart"];

type RailPosition = { current: number; previous: number | null; next: number | null };

export function FieldExplore() {
  const chapter = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLUListElement>(null);
  const stops = useRef<number[]>([]);
  const [position, setPosition] = useState<RailPosition | null>(null);

  useLayoutEffect(() => {
    const section = chapter.current;
    const panel = stage.current;
    const row = track.current;
    if (!section || !panel || !row || new URLSearchParams(location.search).get("motion") === "reduce") return;

    const eligible = window.matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 34rem)");
    const narrow = window.matchMedia("(max-width: 48rem)");
    let previousPosition: RailPosition | null = null;
    let measured = false;
    let travel = 0;

    let frame = 0;
    let glide: ReturnType<typeof scrollGlide> | undefined;
    let lastWheel = -Infinity;

    function place(distance: number) {
      if (!row) return;
      if (Math.abs(row.scrollLeft - distance) > .1) row.scrollLeft = distance;
      const found: RailPosition = { current: 0, previous: null, next: null };
      for (const [index, stop] of stops.current.entries()) {
        if (Math.abs(stop - distance) < Math.abs(stops.current[found.current] - distance)) found.current = index;
        if (stop < travel - 1) found.previous = index;
        if (stop > travel + 1 && found.next === null) found.next = index;
      }
      if (previousPosition?.current !== found.current || previousPosition.previous !== found.previous || previousPosition.next !== found.next) {
        previousPosition = found;
        setPosition(found);
      }
    }

    function cancelGlide() {
      window.cancelAnimationFrame(frame);
      frame = 0;
      glide = undefined;
    }

    function paint(time: number) {
      if (!glide) return;
      const left = glide.at(time);
      place(left);
      if (left === glide.to) cancelGlide();
      else frame = window.requestAnimationFrame(paint);
    }

    function synchronize(ease = false) {
      if (!section || !row || !stops.current.length) return;
      const bounds = section.getBoundingClientRect();
      travel = Math.min(stops.current[stops.current.length - 1], Math.max(0, -bounds.top));
      let distance = travel;
      if (narrow.matches) {
        const index = stops.current.findIndex(stop => stop > travel);
        if (index > 0) {
          const start = stops.current[index - 1];
          const span = stops.current[index] - start;
          // Reserve a reading interval on either side of each centered card.
          // This is a reversible scroll position, so lifting a finger never moves the page.
          const t = Math.min(1, Math.max(0, ((travel - start) / span - .16) / .68));
          distance = start + span * t * t * (3 - 2 * t);
        }
      }
      if (ease && bounds.top <= 0 && bounds.bottom >= window.innerHeight && Math.abs(row.scrollLeft - distance) > 1) {
        glide = scrollGlide(row.scrollLeft, distance, glide);
        if (!frame) frame = window.requestAnimationFrame(paint);
      } else {
        cancelGlide();
        place(distance);
      }
    }

    // Only ease the card's presentation for a wheel-driven scroll. The page,
    // touch gestures, focus jumps and the controls all keep their native travel.
    function noteWheel(event: WheelEvent) {
      lastWheel = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? -Infinity : performance.now();
    }

    function endWheel() { lastWheel = -Infinity; }

    function onScroll() {
      // One wheel notch reaches the page as several scroll events. Ease all of
      // them: placing the later ones directly would cut the glide short.
      synchronize(performance.now() - lastWheel < 400);
    }

    function measure() {
      cancelGlide();
      if (!section || !panel || !row) return;
      const items = Array.from(row.children) as HTMLElement[];
      const wasPinned = stops.current.length > 0;
      const bounds = section.getBoundingClientRect();
      // Keep the same card in view when the reader changes motion or rotates the device.
      const readingChapter = measured && bounds.top <= 1 && bounds.bottom >= window.innerHeight / 2;
      const stackedIndex = readingChapter && !wasPinned && eligible.matches
        ? items.findIndex(item => item.getBoundingClientRect().bottom >= window.innerHeight / 2)
        : -1;
      const pinnedIndex = readingChapter && wasPinned ? previousPosition?.current : undefined;
      measured = true;
      section.toggleAttribute("data-pinned", eligible.matches);
      if (eligible.matches && panel.offsetHeight <= window.innerHeight + 1) {
        const maximum = row.scrollWidth - row.clientWidth;
        if (maximum > 0) {
          const firstLeft = items[0].getBoundingClientRect().left;
          stops.current = items.map(item => Math.min(maximum, Math.round(item.getBoundingClientRect().left - firstLeft)));
          stops.current[items.length - 1] = maximum;
          section.style.setProperty("--rail-travel", maximum + "px");
          if (stackedIndex >= 0) {
            window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top + stops.current[stackedIndex], behavior: "instant" });
          }
          synchronize();
          return;
        }
      }
      section.removeAttribute("data-pinned");
      section.style.removeProperty("--rail-travel");
      row.scrollLeft = 0;
      stops.current = [];
      previousPosition = null;
      setPosition(null);
      if (pinnedIndex !== undefined) items[pinnedIndex].scrollIntoView({ block: "center", behavior: "instant" });
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    window.addEventListener("resize", measure);
    section.addEventListener("wheel", noteWheel, { passive: true });
    for (const input of directInputs) window.addEventListener(input, endWheel, { passive: true, capture: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    eligible.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      section.removeEventListener("wheel", noteWheel);
      for (const input of directInputs) window.removeEventListener(input, endWheel, { capture: true });
      window.removeEventListener("scroll", onScroll);
      cancelGlide();
      eligible.removeEventListener("change", measure);
    };
  }, []);

  function goToCard(index: number | null | undefined, behavior: ScrollBehavior = "instant") {
    const section = chapter.current;
    if (!section || index == null) return;
    const distance = stops.current[index];
    if (distance === undefined) return;
    window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top + distance, behavior });
  }

  function onTrackKey(event: KeyboardEvent<HTMLUListElement>) {
    if (!position || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let index: number;
    switch (event.key) {
      case "ArrowRight": index = position.next ?? cards.length - 1; break;
      case "ArrowLeft": index = position.previous ?? 0; break;
      case "Home": index = 0; break;
      case "End": index = cards.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const item = track.current?.children[index];
    const target = item?.querySelector<HTMLElement>("a") ?? item?.querySelector<HTMLElement>("h3");
    target?.focus({ preventScroll: true });
    goToCard(index);
  }

  return (
    <section ref={chapter} id="explore-field" className={styles.section} aria-labelledby="explore-field-title">
      <div ref={stage} className={styles.stage}>
        <header className={styles.header}>
          <h2 id="explore-field-title" tabIndex={-1}><span>ติดตามแปลง</span> <span>ด้วยภาพดาวเทียม</span></h2>
          <div className={styles.controls}>
            <span className={styles.counter} aria-hidden="true">{String((position?.current ?? 0) + 1).padStart(2, "0")} <i>/</i> 03</span>
            <button type="button" aria-label="การ์ดก่อนหน้า" aria-controls="field-card-track"
              aria-disabled={position?.previous == null} onClick={() => goToCard(position?.previous, "smooth")}>←</button>
            <button type="button" aria-label="การ์ดถัดไป" aria-controls="field-card-track"
              aria-disabled={position?.next == null} onClick={() => goToCard(position?.next, "smooth")}>→</button>
          </div>
        </header>

        <ul ref={track} id="field-card-track" className={styles.track} tabIndex={position ? 0 : undefined}
          aria-label="วิธีติดตามแปลงด้วยภาพดาวเทียม" onKeyDown={onTrackKey}>
          {cards.map((card, index) => <li key={card.id} className={styles.card} data-card={card.id}
            onFocus={event => { if (event.target.matches(":focus-visible")) goToCard(index); }}>
            <article className={styles.cardInner} aria-labelledby={card.id + "-title"}>
              <div className={styles.visual}>
                {card.id === "your-field" && <FieldPhoto alt="ภาพจำลองแปลงนาจากมุมสูง มีเส้นเชื่อมหมุดล้อมพื้นที่ตามคันนา" />}
                {card.id === "mae-hia-archive" && <ArchivePhotos />}
                {card.id === "visit-answer" && <VisitAnswer />}
              </div>
              <div className={styles.body}>
                {"label" in card && <p className={styles.label}>{card.label}</p>}
                <h3 id={card.id + "-title"} tabIndex={-1}>{card.title}</h3>
                <p className={styles.description}>{card.description}</p>
                {"href" in card && <a className={styles.action} data-action={card.id} href={card.href}>
                  {card.action}<span aria-hidden="true">↓</span>
                </a>}
                {card.id === "mae-hia-archive" && <p className={styles.credit}>{archive.attribution}</p>}
              </div>
            </article>
          </li>)}
        </ul>
      </div>
    </section>
  );
}
