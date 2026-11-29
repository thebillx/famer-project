"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type React from "react";
import { AgriScopeWordmark } from "./AgriScopeWordmark";

function Brand({ compact = false, reverse = false }: { compact?: boolean; reverse?: boolean }) {
  return (
    <Link className="as-app-brand" href="/farms" aria-label="AgriScope พื้นที่ทำงานฟาร์ม">
      <AgriScopeWordmark reverse={reverse} />
      {compact ? null : <small className="as-brand-subtitle">THAILAND · FARM INTELLIGENCE</small>}
    </Link>
  );
}

export function PageShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const farmsActive = pathname === "/farms" || pathname.startsWith("/farms/");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeAtDesktop = () => {
      if (desktop.matches) setMenuOpen(false);
    };

    closeAtDesktop();
    desktop.addEventListener("change", closeAtDesktop);
    window.addEventListener("resize", closeAtDesktop);
    return () => {
      desktop.removeEventListener("change", closeAtDesktop);
      window.removeEventListener("resize", closeAtDesktop);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMenuOpen(false);
      requestAnimationFrame(() => menuToggleRef.current?.focus());
    };

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  return (
    <div className="as-shell">
      <a className="as-skip-link" href="#main-content">
        ข้ามไปยังเนื้อหา
      </a>

      <header className="as-app-header">
        <Brand compact reverse />
        <button
          ref={menuToggleRef}
          type="button"
          className="as-menu-toggle"
          aria-label={menuOpen ? "ปิดเมนูนำทาง" : "เปิดเมนูนำทาง"}
          aria-expanded={menuOpen}
          aria-controls="app-navigation-panel"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
            {menuOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </header>

      <aside
        id="app-navigation-panel"
        className="as-sidebar"
        data-mobile-open={menuOpen ? "true" : "false"}
        aria-label="พื้นที่นำทางของแอป"
      >
        <div className="as-sidebar-brand">
          <Brand reverse />
        </div>
        <nav className="as-app-nav" aria-label="เมนูหลัก">
          <Link
            href="/farms"
            className="as-app-nav-link"
            aria-current={farmsActive ? "page" : undefined}
            onClick={() => setMenuOpen(false)}
          >
            <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
              <path d="M4 20V9.5L12 4l8 5.5V20M8 20v-6h8v6M7 10h.01M17 10h.01" />
            </svg>
            <span>ฟาร์ม</span>
          </Link>
        </nav>
        <div className="as-sidebar-note">
          <p className="as-kicker">พื้นที่ทำงานภาคสนาม</p>
          <p>จัดเก็บขอบเขตแปลงและตรวจข้อมูลเมทาดาทา Sentinel-2 ตามคำขอ</p>
        </div>
      </aside>

      <main id="main-content" className="as-app-main" tabIndex={-1}>
        <div className="as-app-content">{children}</div>
      </main>
    </div>
  );
}
