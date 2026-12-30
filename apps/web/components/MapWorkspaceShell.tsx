"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";
import { apiFetch } from "../lib/api";
import { noteSignedIn } from "../lib/signedIn";
import type { User } from "../lib/types";
import { AgriScopeWordmark } from "./AgriScopeWordmark";
import styles from "./map-workspace.module.css";

export function LogoutButton() {
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => apiFetch<void>("/api/v1/auth/logout", { method: "POST" }),
    onSuccess: () => {
      queryClient.clear();
      noteSignedIn(false);
      window.location.replace("/login?mode=login");
    }
  });
  const leaving = logout.isPending || logout.isSuccess;
  return (
    <>
      <button
        type="button"
        className={styles.logout}
        disabled={leaving}
        aria-busy={leaving || undefined}
        onClick={() => logout.mutate()}
      >
        {leaving ? "กำลังออกจากระบบ…" : "ออกจากระบบ"}
      </button>
      {logout.isError ? (
        <p role="alert" className={styles.logoutError}>ยังยืนยันการออกจากระบบไม่ได้ กรุณาลองอีกครั้ง</p>
      ) : null}
    </>
  );
}

export function MapWorkspaceShell({
  children,
  accountLabel = "บัญชีของฉัน",
  showAccountSwitch = false,
  showLogout = false,
  skipLabel = "ข้ามไปยังพื้นที่ทำงาน",
  showNav = true,
}: {
  children: React.ReactNode;
  /** Null leaves the account out of the bar. */
  accountLabel?: string | null;
  showAccountSwitch?: boolean;
  /** Offer sign-out in the top bar. */
  showLogout?: boolean;
  skipLabel?: string;
  /** The main page is where that link goes, so it leaves the link out. */
  showNav?: boolean;
}) {
  const pathname = usePathname();
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main-content">{skipLabel}</a>
      <header className={styles.header}>
        <Link href="/farms" className={styles.brand} aria-label="AgriScope พื้นที่ทำงานแผนที่">
          <AgriScopeWordmark />
        </Link>
        {showNav ? (
          <nav className={styles.nav} aria-label="เมนูพื้นที่ทำงาน">
            <Link href="/farms" aria-current={pathname === "/farms" ? "page" : "location"}>แปลง</Link>
          </nav>
        ) : null}
        {accountLabel === null ? null : (
          <div className={styles.account} data-with-logout={showLogout ? "true" : undefined}>
            <span role="status" aria-label={`บัญชีที่กำลังใช้งาน ${accountLabel}`}>{accountLabel}</span>
            {showAccountSwitch ? <Link href="/login?mode=login" aria-label="เปลี่ยนบัญชี">เปลี่ยนบัญชี</Link> : null}
            {showLogout ? <LogoutButton /> : null}
          </div>
        )}
      </header>
      <main id="main-content" className={styles.main} tabIndex={-1}>{children}</main>
    </div>
  );
}

/**
 * The signed-in top bar for pages outside the map. It reads the account from the
 * shared "current-user" query; until that settles it shows the generic label and no account actions.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const identity = useQuery({
    queryKey: ["current-user"],
    queryFn: ({ signal }) => apiFetch<User>("/api/v1/auth/me", { signal }),
    retry: false
  });
  const signedIn = identity.isSuccess;
  return (
    <MapWorkspaceShell
      accountLabel={signedIn ? identity.data.display_name : "บัญชีของฉัน"}
      showAccountSwitch={signedIn}
      showLogout={signedIn}
      skipLabel="ข้ามไปยังเนื้อหา"
    >
      <div className={styles.appContent}>{children}</div>
    </MapWorkspaceShell>
  );
}

export { styles as mapWorkspaceStyles };
