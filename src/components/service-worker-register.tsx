"use client";

import { useEffect } from "react";

/**
 * Registers the PWA service worker (PLAN M11). Production-only: dev HMR and
 * a SW fight each other (stale chunks, missed updates).
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Offline support is best-effort; the app works without it.
    });
  }, []);
  return null;
}
