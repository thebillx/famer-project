import Link from "next/link";
import type { ReactNode } from "react";
import { AgriScopeWordmark } from "./AgriScopeWordmark";

/** A whole page that says one thing, in the sign-in page's look: signed out, not found, cannot open. */
export function NoticePage({ title, description, role, children }: {
  title: string;
  description: string;
  role?: "alert";
  /** The one next step. */
  children: ReactNode;
}) {
  return (
    <div className="as-auth-page">
      <a className="as-skip-link" href="#main-content">ข้ามไปยังเนื้อหา</a>
      <header className="as-auth-header">
        <Link className="as-public-brand" href="/" prefetch={false} aria-label="AgriScope Thailand หน้าหลัก">
          <AgriScopeWordmark reverse />
        </Link>
      </header>
      <main id="main-content" className="as-auth-main" tabIndex={-1}>
        <div className="as-auth-layout">
          <section className="as-auth-form-panel as-notice">
            <div role={role}>
              <h1 className="as-auth-title">{title}</h1>
              <p>{description}</p>
            </div>
            {children}
          </section>
        </div>
      </main>
    </div>
  );
}

/** Said the same way for a first visit and for an ended session: the page cannot tell them apart. */
export function SignInNotice() {
  return (
    <NoticePage title="กรุณาเข้าสู่ระบบ" description="เข้าสู่ระบบก่อน แล้วจะเห็นแปลงของคุณ" role="alert">
      <Link href="/login?mode=login" className="as-button as-button-primary as-button-lg as-auth-submit">ไปหน้าเข้าสู่ระบบ</Link>
    </NoticePage>
  );
}
