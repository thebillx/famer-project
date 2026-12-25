"use client";

import Link from "next/link";
import type React from "react";
import { AgriScopeWordmark } from "./AgriScopeWordmark";
import styles from "./map-workspace.module.css";

export function MapWorkspaceShell({
  children,
  accountLabel = "บัญชีของฉัน",
  showAccountSwitch = false,
  navAction,
}: {
  children: React.ReactNode;
  accountLabel?: string;
  showAccountSwitch?: boolean;
  /** One extra page link beside ฟาร์ม, for example editing the open field. */
  navAction?: { href: string; label: string; ariaLabel?: string };
}) {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">ข้ามไปยังพื้นที่ทำงาน</a>
      <header className={styles.header}>
        <Link href="/farms" className={styles.brand} aria-label="AgriScope พื้นที่ทำงานแผนที่">
          <AgriScopeWordmark />
        </Link>
        <nav className={styles.nav} aria-label="เมนูพื้นที่ทำงาน">
          <Link href="/farms" aria-current="location">ฟาร์ม</Link>
          {navAction ? <Link href={navAction.href} aria-label={navAction.ariaLabel}>{navAction.label}</Link> : null}
        </nav>
        <div className={styles.account}>
          <span role="status" aria-label={`บัญชีที่กำลังใช้งาน ${accountLabel}`}>{accountLabel}</span>
          {showAccountSwitch ? <Link href="/login?mode=login" aria-label="เปลี่ยนบัญชี">เปลี่ยนบัญชี</Link> : null}
        </div>
      </header>
      <main id="main-content" className={styles.main} tabIndex={-1}>{children}</main>
    </div>
  );
}

export { styles as mapWorkspaceStyles };
