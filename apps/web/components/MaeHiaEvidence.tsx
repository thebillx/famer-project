import archive from "../public/product/mae-hia/manifest.json";
import type { GeoJsonPolygon } from "../lib/types";
import styles from "./mae-hia-evidence.module.css";

const thaiDate = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const displayDate = (date: string) => thaiDate.format(new Date(date));

// The archive describes exactly this public analysis window. A shifted parcel, or a polygon
// with a hole, must not inherit its measurements. GeoJSON rings may start at any vertex.
export function matchesMaeHiaWindow(geometry: GeoJsonPolygon) {
  const [ring] = geometry.coordinates;
  const expected = archive.geometry.coordinates[0].slice(0, -1);
  if (geometry.coordinates.length !== 1 || ring.length !== expected.length + 1) return false;
  const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1];
  if (!same(ring[0], ring[ring.length - 1])) return false;
  const start = expected.findIndex((point) => same(point, ring[0]));
  if (start < 0) return false;
  return [1, -1].some((step) => expected.every((_, i) =>
    same(ring[i], expected[(start + step * i + expected.length) % expected.length])));
}

const outline = archive.context.outlinePercent.map(([x, y]) => `${x},${y}`).join(" ");

export function MaeHiaWindowImage({ observation }: { observation: (typeof archive.observations)[number] }) {
  return <div className={styles.image}>
    <img src={observation.image} width={archive.context.width} height={archive.context.height}
      loading="lazy" alt={`ภาพสีธรรมชาติบริเวณแม่เหียะ วันที่ ${displayDate(observation.date)} พร้อมกรอบแสดงพื้นที่วิเคราะห์`} />
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={outline} />
    </svg>
  </div>;
}

export function MaeHiaEvidence({ readingAnchor }: { readingAnchor?: string }) {
  const comparison: { beforeNdvi: number; afterNdvi: number; deltaNdvi: number; commonPixels: number; totalPixels: number } | null = archive.comparison;
  return <article className={styles.evidence} aria-label="ภาพ Sentinel-2 สองวันที่แม่เหียะ">
    <p className={styles.source}>ภาพดาวเทียมจริง · Sentinel-2B</p>
    <h2 tabIndex={-1}>แม่เหียะ เชียงใหม่</h2>
    <p className={styles.intro}>กรอบสีทองคือพื้นที่ที่ใช้เปรียบเทียบทั้งสองวัน ภายในกรอบมีทั้งพืชและพื้นผิวอื่น</p>
    <div className={styles.pair}>
      {archive.observations.map((observation, index) => <figure key={observation.date}>
        <MaeHiaWindowImage observation={observation} />
        <figcaption><time dateTime={observation.date}>{displayDate(observation.date)}</time>
          {comparison && <strong><span>NDVI </span>{(index === 0 ? comparison.beforeNdvi : comparison.afterNdvi).toFixed(3)}</strong>}
        </figcaption>
      </figure>)}
    </div>
    {comparison ? <p className={styles.measurement}>ค่าเฉลี่ยดัชนีพืชพรรณ (NDVI) เทียบก่อนปัดเศษ
      <b>{Math.abs(comparison.deltaNdvi) < 0.001 ? "ต่างกันน้อยกว่า 0.001" : `ต่างกัน ${Math.abs(comparison.deltaNdvi).toFixed(3)}`}</b></p>
      : <p className={styles.intro}>จุดที่วัดได้ทั้งสองวันมีไม่พอสำหรับสรุปการเปลี่ยนแปลงของ NDVI</p>}
    <details className={styles.details}><summary id={readingAnchor}>ที่มาของภาพและวิธีอ่านค่า</summary>
      <p>NDVI คำนวณจากแสงสีแดงและแสงอินฟราเรดใกล้ที่พื้นผิวสะท้อนกลับ เมื่อเทียบสองวัน ให้ดูค่าในกรอบเดียวกันและดูว่ามีจุดภาพที่ใช้วัดได้ทั้งสองวันกี่จุด</p>
      <p>กรอบนี้เป็นหน้าต่างวิเคราะห์บริเวณพื้นที่เกษตรแม่เหียะ ขอบเขตกรรมสิทธิ์และชนิดพืชต้องตรวจจากหลักฐานอื่น</p>
      {comparison && <p>ใช้จุดภาพเดียวกัน {comparison.commonPixels} จาก {comparison.totalPixels} จุดในกรอบ หลังคัดจุดที่ใช้วัดไม่ได้ การเปลี่ยนแปลงของ NDVI เพียงอย่างเดียวยังบอกสาเหตุไม่ได้</p>}
      {comparison && <p>ผลต่างจากค่าก่อนปัดเศษ (วันที่สองลบวันแรก) เท่ากับ {comparison.deltaNdvi.toFixed(5).replace("-", "−")}</p>}
      <p>ภาพขยายเฉพาะกรอบ · จุดภาพละ {archive.context.pixelSizeMeters} เมตร</p>
      <div className={styles.pair}>{archive.observations.map((observation) =>
        <figure key={observation.productId}>
          <img className={styles.detailImage} loading="lazy" src={observation.detailImage} alt={`ภาพขยายในกรอบวิเคราะห์ ${displayDate(observation.date)}`} />
          <figcaption><a href={observation.sourceUrl}>รายการภาพต้นทาง · {displayDate(observation.date)}</a></figcaption>
        </figure>)}</div>
      <a href={archive.locationSourceUrl}>ข้อมูลพื้นที่อ้างอิง</a>
    </details>
    <p className={styles.credit}><a href={archive.licenseUrl}>{archive.attribution}</a></p>
  </article>;
}
