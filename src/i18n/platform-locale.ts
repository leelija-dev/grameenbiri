import { hasLocale } from "next-intl";

import { routing, type AppLocale } from "./routing";

/**
 * How long a resolved platform locale is reused before re-reading the DB.
 *
 * This is a BACKSTOP, not the freshness mechanism: the cache lives on
 * `globalThis` (below) and `saveSettingsAction` calls
 * `resetPlatformLocaleCache()`, so a save is visible immediately in this
 * process. The TTL only covers deployments that run the proxy in more than
 * one process - 10s of staleness there instead of the old 60s.
 */
const TTL_MS = 10_000;

type CacheEntry = { value: AppLocale; at: number };

/**
 * Held on `globalThis` rather than in module scope: Next compiles `proxy.ts`
 * and the app (server actions, layouts) into SEPARATE bundles - `.next/server/
 * middleware.js` vs the app chunks - so each gets its own copy of this module
 * and its own `let cache`. One process, one `globalThis`, so a reset written
 * by an action is read by the proxy.
 */
const CACHE_KEY = "bidiPlatformLocaleCache";
const store = globalThis as unknown as Record<string, CacheEntry | undefined>;

/**
 * Platform default locale (`AppSetting.defaultLocale` - the Settings →
 * "ডিফল্ট ভাষা" dropdown).
 *
 * A bare URL means "this visitor has expressed no preference", so it renders
 * in the platform default rather than the compile-time constant in `routing.ts`.
 * Without this the dropdown writes a value that nothing ever reads.
 *
 * Design notes:
 *  - Cached for TTL_MS: the proxy runs on every page request, so an uncached
 *    query would add a round-trip to each one.
 *  - Loaded through a dynamic import so the Prisma client is only pulled in
 *    when the proxy actually needs it.
 *  - Any failure degrades to `routing.defaultLocale` - a database blip must
 *    never take the site's routing down.
 */
export async function platformDefaultLocale(): Promise<AppLocale> {
  const now = Date.now();
  const cached = store[CACHE_KEY];
  if (cached && now - cached.at < TTL_MS) return cached.value;

  let value: AppLocale = routing.defaultLocale;
  try {
    const { prisma } = await import("@/lib/db");
    const row = await prisma.appSetting.findUnique({
      where: { id: "singleton" },
      select: { defaultLocale: true },
    });
    if (row && hasLocale(routing.locales, row.defaultLocale)) value = row.defaultLocale;
  } catch {
    // DB unreachable - fall back to the configured default, retry next TTL.
  }

  store[CACHE_KEY] = { value, at: now };
  return value;
}

/** Forget the cached value - called when AppSetting.defaultLocale changes. */
export function resetPlatformLocaleCache(): void {
  store[CACHE_KEY] = undefined;
}
