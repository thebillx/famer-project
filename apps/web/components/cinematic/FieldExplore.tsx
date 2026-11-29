"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import archive from "../../public/product/mae-hia/manifest.json";
import styles from "./field-explore.module.css";

type FieldExploreCard = {
  id: string;
  art: "field" | "diptych" | "ndvi";
  label: string;
  title: string;
  description: string;
  action: string;
  href: string;
  credit?: string;
  featured?: boolean;
};

const cards: readonly FieldExploreCard[] = [
  {
    id: "your-field",
    art: "field",
    label: "ภาพจำลอง",
    title: "เริ่มจากขอบเขตแปลง",
    description: "สร้างฟาร์มและวาดขอบเขตแปลงของคุณบนแผนที่",
    action: "สมัครสมาชิก",
    href: "/login?mode=register",
    featured: true,
  },
  {
    id: "mae-hia-archive",
    art: "diptych",
    label: "ภาพถ่ายจริง · Sentinel-2B",
    title: "ดูภาพจริงจากแม่เหียะ",
    description: "เปรียบเทียบพื้นที่เดียวกันจากสองวัน พร้อมตรวจที่มาของภาพ",
    action: "เปิดภาพแม่เหียะ",
    href: "#results",
    credit: archive.attribution,
  },
  {
    id: "read-ndvi",
    art: "ndvi",
    label: "ดัชนีพืชพรรณ · แม่เหียะ",
    title: "อ่านค่า NDVI สองวัน",
    description: "NDVI ช่วยอ่านความต่างของการสะท้อนแสงพืช ไม่ได้บอกสาเหตุเพียงลำพัง",
    action: "อ่านวิธีตีความ",
    href: "#field-reading",
    credit: archive.attribution,
  },
] as const;

const archiveDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const archiveDates = archive.observations.map((observation) => archiveDate.format(new Date(observation.date)));
const comparison = archive.comparison ?? null;
const ndviDifference = comparison
  ? Math.abs(comparison.deltaNdvi) < 0.001
    ? "ต่างกันน้อยกว่า 0.001"
    : `ต่างกัน ${Math.abs(comparison.deltaNdvi).toFixed(3)}`
  : null;

export function LandedFieldFrame({ alt = "" }: { alt?: string }) {
  return <picture>
    <source media="(max-aspect-ratio: 1/1)" srcSet="/cinematic/home-flight/landed-portrait.webp" />
    <img src="/cinematic/home-flight/landed-wide.webp" width={1440} height={900} loading="lazy" alt={alt} />
  </picture>;
}

export function FieldExplore({ onRegister }: { onRegister: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const track = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState<{ start: boolean; end: boolean } | null>(null);

  function measure() {
    const row = track.current;
    if (!row) return;
    const start = row.scrollLeft <= 1;
    const end = row.scrollLeft >= row.scrollWidth - row.clientWidth - 1;
    setEdges(previous => previous?.start === start && previous.end === end ? previous : { start, end });
  }

  useEffect(() => {
    const row = track.current;
    if (!row) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  function navigate(key: string, focusedCard?: Element | null) {
    const row = track.current;
    if (!row) return;
    const items = Array.from(row.children) as HTMLElement[];
    const maximum = row.scrollWidth - row.clientWidth;
    // On a wide screen several cards share the last reachable snap position.
    const stops = items.map(item => Math.min(item.offsetLeft - items[0].offsetLeft, maximum));
    let left: number;
    if (focusedCard) {
      const current = items.indexOf(focusedCard as HTMLElement);
      const index = key === "Home" ? 0 : key === "End" ? items.length - 1
        : Math.max(0, Math.min(items.length - 1, current + (key === "ArrowLeft" ? -1 : 1)));
      left = stops[index];
      items[index].querySelector("a")?.focus({ preventScroll: true });
    } else if (key === "ArrowRight") {
      left = stops.find(stop => stop > row.scrollLeft + 1) ?? maximum;
    } else if (key === "ArrowLeft") {
      left = stops.reverse().find(stop => stop < row.scrollLeft - 1) ?? 0;
    } else {
      left = key === "Home" ? 0 : maximum;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollTo({ left, behavior: reduced ? "instant" : "smooth" });
  }

  function handleTrackKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const focused = event.target instanceof Element ? event.target.closest("li") : null;
    navigate(event.key, focused);
    if (!focused && (event.key === "Home" || event.key === "End")) {
      const edge = event.key === "Home" ? track.current?.firstElementChild : track.current?.lastElementChild;
      edge?.querySelector("a")?.focus({ preventScroll: true });
    }
  }

  return (
    <section id="explore-field" className={styles.section} aria-labelledby="explore-field-title">
      <div className={styles.intro}>
        <h2 id="explore-field-title" tabIndex={-1}>จากวงโคจร สู่แปลงของคุณ</h2>
      </div>

      <div className={styles.rail} data-hydrated={edges && !(edges.start && edges.end) || undefined}>
        <button
          type="button"
          className={styles.railButton}
          aria-label="การ์ดก่อนหน้า"
          disabled={!edges || edges.start}
          onClick={() => navigate("ArrowLeft")}
        >
          <span aria-hidden="true">←</span>
        </button>
        <button
          type="button"
          className={styles.railButton}
          aria-label="การ์ดถัดไป"
          disabled={!edges || edges.end}
          onClick={() => navigate("ArrowRight")}
        >
          <span aria-hidden="true">→</span>
        </button>
      </div>

      <ul
        ref={track}
        className={styles.track}
        tabIndex={0}
        aria-label="เนื้อหาเกี่ยวกับแปลงและภาพดาวเทียม"
        onKeyDown={handleTrackKeyDown}
        onScroll={measure}
      >
        {cards.map(card => (
          <li
            key={card.id}
            className={styles.card}
            data-card={card.id}
            data-featured={card.featured || undefined}
          >
            <article className={styles.cardInner} aria-labelledby={`${card.id}-title`}>
              <figure className={`${styles.media} ${card.art === "field" ? styles.fieldArt : card.art === "diptych" ? styles.diptychArt : styles.ndviArt}`}>
                {card.art === "field" && <LandedFieldFrame alt="ภาพจำลองแปลงนาริมโค้งน้ำเมื่อกล้องลงถึงแปลง" />}
                {card.art === "diptych" && (
                  <div className={styles.diptych} aria-label="ภาพ Sentinel-2B สองวันจากแม่เหียะ">
                    {archive.observations.map((observation, observationIndex) => (
                      <div className={styles.archiveFrame} key={observation.date}>
                        <img src={observation.image} width={archive.context.width} height={archive.context.height}
                          alt={`ภาพสีธรรมชาติบริเวณหน้าต่างวิเคราะห์แม่เหียะ วันที่ ${archiveDates[observationIndex]}`} loading="lazy" />
                        <span>{archiveDates[observationIndex]}</span>
                      </div>
                    ))}
                  </div>
                )}
                {card.art === "ndvi" && (
                  <div className={styles.ndviArtwork} aria-label="ค่า NDVI จากภาพ Sentinel-2B สองวัน">
                    {comparison ? <>
                      <div className={styles.ndviReadout}>
                        <div><span>{archiveDates[0]}</span><strong>{comparison.beforeNdvi.toFixed(3)}</strong></div>
                        <div><span>{archiveDates[1]}</span><strong>{comparison.afterNdvi.toFixed(3)}</strong></div>
                      </div>
                      <p className={styles.ndviDelta}>ผลต่างระหว่างสองวัน <b>{ndviDifference}</b></p>
                    </> : <p className={styles.ndviUnavailable}>ยังไม่มีค่าที่วัดได้เพียงพอสำหรับเปรียบเทียบ</p>}
                  </div>
                )}
                {card.art === "field" && <span className={styles.mediaWash} aria-hidden="true" />}
              </figure>
              <div className={styles.cardBody}>
                <p className={styles.cardLabel}>{card.label}</p>
                <h3 id={`${card.id}-title`}>{card.title}</h3>
                <p className={styles.description}>{card.description}</p>
                {card.credit && <p className={styles.credit}>{card.credit}</p>}
                <a
                  className={styles.action}
                  aria-haspopup={card.featured ? "dialog" : undefined}
                  data-action={card.id}
                  href={card.href}
                  onClick={card.featured ? onRegister : undefined}
                >
                  <span>{card.action}</span>
                  <span aria-hidden="true">{card.featured ? "→" : "↓"}</span>
                </a>
              </div>
            </article>
          </li>
        ))}
      </ul>
    </section>
  );
}
