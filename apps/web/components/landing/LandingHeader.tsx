import Link from "next/link";
import styles from "../../app/landing.module.css";
import { AgriScopeWordmark } from "../AgriScopeWordmark";
import { landingNavItems } from "./landing-content";

export function LandingHeader() {
  return (
    <header className={styles.header}>
      <a className={styles.skipLink} href="#main-content">
        ข้ามไปยังเนื้อหา
      </a>
      <div className={`${styles.container} ${styles.headerInner}`}>
        <Link className={styles.brand} href="/" aria-label="AgriScope Thailand หน้าหลัก">
          <AgriScopeWordmark />
          <small className={styles.brandSubtitle}>THAILAND · FARM INTELLIGENCE</small>
        </Link>

        <nav className={styles.headerNav} aria-label="เมนูหลัก">
          {landingNavItems.slice(0, 3).map((item) => (
            <a key={item.href} href={item.href}>
              {item.label}
            </a>
          ))}
        </nav>

        <div className={styles.headerActions}>
          <Link className={`${styles.button} ${styles.buttonPrimary} ${styles.headerPrimary}`} href="/login">
            ขอ Demo
          </Link>
        </div>
      </div>
    </header>
  );
}
