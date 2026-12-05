import type { MetadataRoute } from "next";

/**
 * PWA manifest (PLAN M11). Served at /manifest.webmanifest by Next.
 * NetworkOnly for app data (no offline mode in v1 - client decision);
 * the SW still caches static assets for instant repeat visits.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Grameen Biri",
    short_name: "Grameen Biri",
    description: "Bidi manufacturing: stock, registers, agents, packaging, payments.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#0f172a",
    theme_color: "#0f172a",
    lang: "bn",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
