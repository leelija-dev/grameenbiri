import type { MetadataRoute } from "next";

/**
 * robots.txt (Lighthouse SEO check + crawl guidance).
 *
 * Only the public surface is crawlable: the landing page (/) and /login.
 * Everything the proxy gates behind a session - the whole (app) tree, which
 * also carries per-page `robots: noindex` metadata - is disallowed here so
 * crawlers never burn budget on pages they cannot see.
 *
 * Bare paths are Bengali (next-intl `as-needed`), so every private segment
 * exists in three shapes: /stock, /bn/stock and /en/stock.
 */
export default function robots(): MetadataRoute.Robots {
  const appPaths = [
    "/admin",
    "/stock",
    "/agents",
    "/packaging",
    "/packaging-agents",
    "/reports",
    "/registers",
    "/payments",
  ];

  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/login"],
      disallow: [
        "/api/",
        "/health",
        ...appPaths,
        ...appPaths.map((p) => `/bn${p}`),
        ...appPaths.map((p) => `/en${p}`),
      ],
    },
  };
}
