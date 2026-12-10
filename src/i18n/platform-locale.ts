import { hasLocale } from "next-intl";

import { routing } from "./routing";

/** How long a resolved platform locale is reused before re-reading the DB. */
const TTL_MS = 60_000;

let cache: { value: string; at: number } | null = null;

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
 *    query would add a round-trip to each one. One query a minute is free.
 *  - Loaded through a dynamic import so the Prisma client is only pulled in
 *    when the proxy actually needs it.
 *  - Any failure degrades to `routing.defaultLocale` - a database blip must
 *    never take the site's routing down.
 */
export async function platformDefaultLocale(): Promise<string> {
  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) return cache.value;

  let value = routing.defaultLocale;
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

  cache = { value, at: now };
  return value;
}

/** Test seam: forget the cached value so a test can change the setting. */
export function resetPlatformLocaleCache(): void {
  cache = null;
}
