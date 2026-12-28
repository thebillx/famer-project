import type { Metadata } from "next";
import Link from "next/link";
import { AgriScopeWordmark } from "../../components/AgriScopeWordmark";

export const metadata: Metadata = { title: "ข้อมูลของคุณ · AgriScope" };

const SECTIONS = [
  {
    title: "เราเก็บอะไร",
    items: [
      "อีเมล ชื่อของคุณ และชื่อองค์กร ที่กรอกตอนสมัคร",
      "รหัสผ่านแบบเข้ารหัส เราเปิดดูรหัสจริงไม่ได้",
      "ชื่อแปลงและขอบแปลงที่คุณวาด",
      "ผลวัดความเขียวจากดาวเทียม และวันที่คุณกดว่าไปดูแปลงแล้ว"
    ]
  },
  {
    title: "ใช้ทำอะไร",
    items: ["บอกว่าต้องไปดูแปลงไหม และไปดูด้านไหน", "ให้คุณเข้าสู่ระบบได้"]
  },
  {
    title: "ส่งให้ใครบ้าง",
    items: [
      "ส่งขอบแปลงให้ Copernicus ซึ่งเป็นบริการดาวเทียมของยุโรป เพื่อขอภาพของแปลง โดยไม่ส่งชื่อหรืออีเมลของคุณ",
      "ภาพแผนที่โหลดจากบริการแผนที่โดยตรง บริการนั้นจึงเห็นว่ามือถือของคุณกำลังดูบริเวณไหน",
      "ถ้ากด “ไปที่ตำแหน่งฉัน” ตำแหน่งจะใช้เลื่อนแผนที่ในเครื่องคุณ เราไม่เก็บไว้"
    ]
  },
  {
    title: "ถ้าอยากลบ",
    items: [
      "ลบแปลงในแอป: แปลงจะหายจากหน้าจอ แต่ข้อมูลยังอยู่ในระบบ",
      "ลบทิ้งทั้งหมด: ติดต่อผู้ดูแล AgriScope เราจะลบบัญชี แปลง และผลวัดออกจากระบบ",
      "ข้อมูลสำรองจะหายตามไปภายใน 7 วันหลังลบ"
    ]
  }
];

export default function PrivacyPage() {
  return (
    <div className="as-auth-page">
      <header className="as-auth-header">
        <Link className="as-public-brand" href="/" prefetch={false} aria-label="AgriScope Thailand หน้าหลัก">
          <AgriScopeWordmark reverse />
        </Link>
      </header>
      <main id="main-content" className="as-auth-main">
        <article className="as-auth-form-panel as-privacy">
          <h1 className="as-auth-title">ข้อมูลของคุณ</h1>
          <p>ตอนนี้ AgriScope อยู่ในช่วงทดลองใช้</p>
          {SECTIONS.map((section) => (
            <section key={section.title}>
              <h2>{section.title}</h2>
              <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
            </section>
          ))}
          <p><Link href="/login?mode=register" prefetch={false}>ไปหน้าสมัครสมาชิก</Link></p>
        </article>
      </main>
    </div>
  );
}
