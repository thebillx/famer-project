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
      loading="lazy" alt={`ภาพถ่ายดาวเทียมแม่เหียะ วันที่ ${displayDate(observation.date)} กรอบสีทองตรงกลางล้อมพื้นที่ที่นำมาเปรียบเทียบ`} />
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={outline} />
    </svg>
  </div>;
}

export function MaeHiaEvidence({ readingAnchor }: { readingAnchor?: string }) {
  const comparison: { beforeNdvi: number; afterNdvi: number; deltaNdvi: number; commonPixels: number; totalPixels: number } | null = archive.comparison;
  return <article className={styles.evidence} aria-label="ภาพ Sentinel-2 สองวันที่แม่เหียะ">
    <p className={styles.source}>ตัวอย่างภาพถ่ายจริงจากดาวเทียม Sentinel-2B</p>
    <h2 tabIndex={-1}>แม่เหียะ เชียงใหม่</h2>
    <p className={styles.intro}>กรอบสีทองล้อมพื้นที่เดียวกันในทั้งสองภาพ ภายในกรอบมีทั้งพืชและพื้นผิวอื่น ค่า NDVI ช่วยติดตามความเขียวของพืชในบริเวณนี้</p>
    <div className={styles.pair}>
      {archive.observations.map((observation, index) => <figure key={observation.date}>
        <MaeHiaWindowImage observation={observation} />
        <figcaption><time dateTime={observation.date}>{displayDate(observation.date)}</time>
          {comparison && <strong><span>NDVI </span>{(index === 0 ? comparison.beforeNdvi : comparison.afterNdvi).toFixed(3)}</strong>}
        </figcaption>
      </figure>)}
    </div>
    {comparison ? <p className={styles.measurement}>ค่าเฉลี่ย NDVI ใต้ภาพปัดเป็นทศนิยม 3 ตำแหน่ง เมื่อเทียบค่าก่อนปัดเศษ ทั้งสองวัน
      <b>{Math.abs(comparison.deltaNdvi) < 0.001 ? "ต่างกันน้อยกว่า 0.001" : `ต่างกัน ${Math.abs(comparison.deltaNdvi).toFixed(3)}`}</b></p>
      : <p className={styles.intro}>มีจุดที่วัดซ้ำได้ทั้งสองวันไม่พอ จึงยังบอกไม่ได้ว่าความเขียวของพืชเปลี่ยนไปแค่ไหน</p>}
    <details className={styles.details}><summary id={readingAnchor}>ที่มาของภาพและวิธีอ่านค่า</summary>
      <p>ค่า NDVI คำนวณจากแสงสีแดงและแสงอินฟราเรดใกล้ที่สะท้อนจากพื้นผิวไปถึงดาวเทียม หากค่าเปลี่ยน ควรสำรวจพื้นที่จริงเพื่อหาสาเหตุ</p>
      <p>กรอบสีทองแสดงเฉพาะบริเวณที่วัดค่า หากต้องการทราบแนวเขตกรรมสิทธิ์ ให้ดูข้อมูลจากหน่วยงานที่ดูแลที่ดิน ส่วนชนิดพืชให้ตรวจสอบในพื้นที่</p>
      {comparison && <p>เราเทียบเฉพาะจุดที่วัดได้ทั้งสองวัน ในกรอบนี้ใช้ได้ {comparison.commonPixels} จาก {comparison.totalPixels} จุด</p>}
      {comparison && <p>เมื่อนำค่าเฉลี่ยวันที่สองลบด้วยค่าเฉลี่ยวันแรกก่อนปัดเศษ ผลต่างอยู่ที่ประมาณ {comparison.deltaNdvi.toFixed(5).replace("-", "−")}</p>}
      <p>ภาพขยายในกรอบสีทอง แต่ละจุดภาพกว้าง {archive.context.pixelSizeMeters} เมตร</p>
      <div className={styles.pair}>{archive.observations.map((observation) =>
        <figure key={observation.productId}>
          <img className={styles.detailImage} loading="lazy" src={observation.detailImage} alt={`ภาพขยายพื้นที่ในกรอบสีทองที่แม่เหียะ วันที่ ${displayDate(observation.date)}`} />
          <figcaption><a href={observation.sourceUrl}>ข้อมูลภาพวันที่ {displayDate(observation.date)} จาก Copernicus</a></figcaption>
        </figure>)}</div>
      <a href={archive.locationSourceUrl}>ข้อมูลพื้นที่แม่เหียะจากคณะเกษตรศาสตร์ มหาวิทยาลัยเชียงใหม่</a>
    </details>
    <p className={styles.credit}>{archive.attribution} <a href={archive.licenseUrl}>เงื่อนไขการใช้ภาพดาวเทียม</a></p>
  </article>;
}
