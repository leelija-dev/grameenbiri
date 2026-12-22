import createIntlMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  parseLocalePreference,
  resolveLocale,
  serializeLocalePreference,
  type LocaleResolution,
} from "./i18n/locale-cookie";
import { platformDefaultLocale } from "./i18n/platform-locale";
import { routing, unlocalizeHref, type AppLocale } from "./i18n/routing";

/**
 * next-intl snapshots its routing config when the middleware is created
 * (`receiveRoutingConfig` returns a fresh object), so the platform default can
 * only be injected by building the middleware per default-locale. Two locales,
 * built once each - creating one is an object spread.
 *
 * - BARE path: built with the RESOLVED locale, which makes next-intl serve the
 *   path through an internal rewrite - the address bar never changes, so the
 *   next request resolves the setting again. This is what keeps a Settings
 *   change visible on refresh instead of pinning the visitor to a prefix.
 * - PREFIXED path: built with the compile-time default. The rendered locale
 *   comes from the prefix either way; this only stops `as-needed` from
 *   stripping `/bn/...` (which would cost a redirect on every navigation)
 *   while still canonicalising the redundant `/en/...` to bare.
 */
const intlByDefaultLocale = new Map<AppLocale, ReturnType<typeof createIntlMiddleware>>();

function intlFor(defaultLocale: AppLocale): ReturnType<typeof createIntlMiddleware> {
  let intl = intlByDefaultLocale.get(defaultLocale);
  if (!intl) {
    intl = createIntlMiddleware({ ...routing, defaultLocale });
    intlByDefaultLocale.set(defaultLocale, intl);
  }
  return intl;
}

/** Auth.js session cookie names (secure variant used under HTTPS). */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/** Locale named by the path prefix, or "" when the path is bare. */
function pathLocale(pathname: string): AppLocale | "" {
  for (const locale of routing.locales) {
    if (pathname === `/${locale}` || pathname.startsWith(`/${locale}/`)) return locale;
  }
  return "";
}

/**
 * Persist the resolved preference when it differs from what the request had.
 *
 * `persist = false` for background RSC prefetches (`Next-Router-Prefetch: 1`):
 * a hover/viewport prefetch of a `/bn/...` nav link is NOT the visitor
 * following that url, so it must serve the url's locale while leaving their
 * remembered pick alone - otherwise one prefetch silently downgrades an
 * explicit `e:en` pick back to Bengali (08-locale's English switch).
 */
function withPreference<T extends NextResponse>(
  response: T,
  resolution: LocaleResolution | null,
  previous: string | undefined,
  persist = true,
): T {
  if (!persist) return response;
  const next = resolution?.preference ? serializeLocalePreference(resolution.preference) : null;
  if (next === null || next === previous) return response;
  response.cookies.set(LOCALE_COOKIE, next, {
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
  });
  return response;
}

/**
 * Next 16 renamed the middleware convention to `proxy`.
 *
 * Three jobs:
 *  1. Locale handling via next-intl. Locale detection is OFF (see
 *     i18n/routing.ts), so an explicit /bn prefix always wins.
 *  2. Platform default locale: a path with NO prefix means "no preference", so
 *     it renders in `AppSetting.defaultLocale` (i18n/platform-locale.ts), read
 *     live and never turned into a URL prefix - see i18n/locale-cookie.ts for
 *     how an explicit pick is kept across a settings change. Probes and API
 *     routes are never localised.
 *  3. Auth gate: no session cookie on a protected path -> bounce to /login.
 *     This is a fast presence check ONLY - authoritative validation (registry
 *     row, revocation, permissions) happens in the (app) layout via auth().
 *
 * Runs on the Node.js runtime - Next 16 does not support the edge runtime in
 * `proxy` - which is what makes the AppSetting read in step 2 possible.
 */
export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Public paths: locale handling only. `as-needed` makes the default locale
  // bare, but a user may still land on /bn/login or /en/login (bookmarked,
  // typed, or handed over by the auth gate) - match login on any prefix, or
  // the gate would bounce a public page to itself with a callback loop.
  const barePath = unlocalizeHref(pathname);
  const isPublic = barePath === "/login" || pathname.startsWith("/api/") || pathname === "/health";
  const prefix = pathLocale(pathname);

  // Only routes that actually render UI take a locale. `/api/*` and `/health`
  // are already excluded by the matcher; this keeps direct calls (tests) and
  // any future matcher change from redirecting a cron probe to /bn/health.
  const isLocalisedRoute = !pathname.startsWith("/api/") && pathname !== "/health";

  // Resolve the locale for this request: the live platform default plus the
  // visitor's remembered preference. Costs nothing when the path already has a
  // prefix AND the setting is cached (the common case).
  const previousPreference = request.cookies.get(LOCALE_COOKIE)?.value;
  const resolution = isLocalisedRoute
    ? resolveLocale({
        defaultLocale: await platformDefaultLocale(),
        prefix: prefix === "" ? null : prefix,
        preference: parseLocalePreference(previousPreference),
      })
    : null;
  // Next Link prefetches share the cookie jar: serving them in the url's
  // locale is right, but they must never rewrite the visitor's pick.
  const persistPreference = request.headers.get("next-router-prefetch") !== "1";

  if (!isPublic) {
    const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
    if (!hasSession) {
      // Preserve the locale prefix: /bn/stocks -> /bn/login, /en/stocks ->
      // /en/login, and a BARE path stays bare - /login renders the resolved
      // locale itself (the platform default, or the visitor's own pick), so
      // prefixing it here would only add a hop. callbackUrl is the RAW
      // pathname (already locale-prefixed when present).
      const loginUrl = new URL(prefix === "" ? "/login" : `/${prefix}/login`, request.url);
      loginUrl.searchParams.set("callbackUrl", pathname);
      return withPreference(NextResponse.redirect(loginUrl), resolution, previousPreference, persistPreference);
    }
  }

  if (resolution === null) return NextResponse.next();

  // The platform default moved on from under an auto visitor: drop them on the
  // bare url, which re-resolves (and re-writes the auto space) from scratch.
  if (resolution.redirectToBare) {
    const url = request.nextUrl.clone();
    url.pathname = barePath;
    return withPreference(NextResponse.redirect(url), resolution, previousPreference, persistPreference);
  }

  const intl = prefix === "" ? intlFor(resolution.locale) : intlFor(routing.defaultLocale);
  return withPreference(intl(request), resolution, previousPreference, persistPreference);
}

export const config = {
  // Skip API routes, the health probe, Next internals and files with dots.
  matcher: ["/((?!api|health|_next|_vercel|.*\\..*).*)"],
};
