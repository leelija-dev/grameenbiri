/* Grameen Biri service worker (PLAN M11).
 *
 * v1 policy: NO offline data (client decision - authenticated content is
 * never cached). The SW only:
 *   - serves same-origin static assets (_next/static, /icons) from cache
 *     after a network-first attempt (instant repeat visits)
 *   - lets everything else pass straight to the network
 *   - cleans old cache versions on activate
 */

const CACHE = "grameenbiri-v1";
const STATIC_PREFIXES = ["/_next/static/", "/icons/"];

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  const isStatic = STATIC_PREFIXES.some((p) => url.pathname.startsWith(p));
  if (!isStatic) return; // NetworkOnly for everything else (auth pages, APIs, RSC)

  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(event.request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE);
          cache.put(event.request, fresh.clone());
        }
        return fresh;
      } catch {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        throw new Error("network unavailable");
      }
    })(),
  );
});
