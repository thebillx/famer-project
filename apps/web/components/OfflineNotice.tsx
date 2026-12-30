"use client";

import { onlineManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

/** One line for every page: work asked for without a connection waits, and goes on by itself. */
export function OfflineNotice() {
  const online = useSyncExternalStore(
    (notify) => onlineManager.subscribe(notify),
    () => onlineManager.isOnline(),
    () => true
  );
  return online ? null : <p className="as-offline" role="status">ไม่มีอินเทอร์เน็ต ต่อได้แล้วจะทำต่อให้เอง</p>;
}
