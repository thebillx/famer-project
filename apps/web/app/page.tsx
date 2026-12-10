import type { Metadata } from "next";
import { HomeFlight } from "../components/cinematic/HomeFlight";
import { MaeHiaEvidence } from "../components/MaeHiaEvidence";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "AgriScope Thailand | ติดตามแปลงด้วยภาพดาวเทียม",
  description: "วาดขอบแปลงบนแผนที่ แล้วเทียบภาพดาวเทียมคนละวัน เพื่อดูว่าแปลงของคุณเปลี่ยนไปอย่างไร",
};

export default function HomePage() {
  return (
    <div className={styles.page}>
      <a href="#main-content" className={styles.skipLink}>ข้ามไปยังเนื้อหา</a>
      <HomeFlight evidence={<MaeHiaEvidence readingAnchor="field-reading" />} />
    </div>
  );
}
