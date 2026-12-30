import Link from "next/link";
import { NoticePage } from "../components/NoticePage";

export default function NotFound() {
  return (
    <NoticePage title="ไม่พบหน้านี้" description="ลิงก์อาจผิด หรือหน้านี้ถูกเอาออกแล้ว">
      <Link href="/farms" className="as-button as-button-primary as-button-lg as-auth-submit">ไปแปลงของฉัน</Link>
    </NoticePage>
  );
}
