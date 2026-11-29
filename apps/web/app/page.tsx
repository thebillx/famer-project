import type { Metadata } from "next";
import { HomeFlight } from "../components/cinematic/HomeFlight";
import { MaeHiaEvidence } from "../components/MaeHiaEvidence";
import { LandingFooter, LandingSections } from "../components/landing/LandingSections";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "AgriScope Thailand | จากวงโคจรถึงแปลงจริง",
  description: "มองเห็นความเปลี่ยนแปลงของแปลงเกษตร ผ่านภาพถ่ายดาวเทียม Sentinel-2 เพื่อช่วยจัดลำดับการลงพื้นที่ตรวจสอบ",
};

export default function HomePage() {
  return (
    <div className={styles.page}>
      <a href="#main-content" className={styles.skipLink}>ข้ามไปยังเนื้อหา</a>
      <HomeFlight evidence={<MaeHiaEvidence readingAnchor="field-reading" />}>
        <LandingSections compact />
      </HomeFlight>
      <LandingFooter compact />
    </div>
  );
}
