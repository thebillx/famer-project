import { useEffect, useState } from "react";

const KEY = "agriscope-signed-in";

/**
 * This browser's own note that someone signed in, so the home page can lead back to the fields
 * without asking the server on every visit. It opens nothing: an old note leads to the sign-in page.
 */
export function noteSignedIn(value: boolean) {
  try {
    if (value) window.localStorage.setItem(KEY, "1");
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked; the home page then offers to sign in, as for a new visitor.
  }
}

/** Where the home page's account link goes. The server's page always offers to sign in. */
export function useAccountLink(): { href: string; label: string } {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    try {
      setSignedIn(window.localStorage.getItem(KEY) === "1");
    } catch {
      setSignedIn(false);
    }
  }, []);
  return signedIn ? { href: "/farms", label: "ไปแปลงของคุณ" } : { href: "/login?mode=login", label: "เข้าสู่ระบบ" };
}
