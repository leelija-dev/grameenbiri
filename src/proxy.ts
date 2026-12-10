import createIntlMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { platformDefaultLocale } from "./i18n/platform-locale";
import { routing, unlocalizeHref } from "./i18n/routing";

const intl = createIntlMiddleware(routing);

/** Auth.js session cookie names (secure variant used under HTTPS). */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/** Locale prefix carried by the path, or "" when the path is bare. */
function pathLocalePrefix(pathname: string): string {
  if (pathname === "/en" || pathname.startsWith("/en/")) return "/en";
  if (pathname === "/bn" || pathname.startsWith("/bn/")) return "/bn";
  return "";
}

/**
 * Next 16 renamed the middleware convention to `proxy`.
 *
 * Three jobs:
 *  1. Locale handling via next-intl. Locale detection is OFF
 *     (see i18n/routing.ts), so an explicit /en prefix always wins.
 *  2. Platform default locale: a path with NO prefix means "no preference",
 *     so it is redirected to AppSetting.defaultLocale when that differs from
 *     the routing default. Probes and API routes are never localised.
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
  const pathPrefix = pathLocalePrefix(pathname);

  // Only routes that actually render UI take a locale. `/api/*` and `/health`
  // are already excluded by the matcher; this keeps direct calls (tests) and
  // any future matcher change from redirecting a cron probe to /en/health.
  const isLocalisedRoute = !pathname.startsWith("/api/") && pathname !== "/health";

  // A bare path carries no preference -> resolve the platform default. Costs
  // nothing when the path already has a prefix (the common /en case).
  const platformLocale =
    isLocalisedRoute && pathPrefix === "" ? await platformDefaultLocale() : null;

  if (!isPublic) {
    const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
    if (!hasSession) {
      // Preserve the locale prefix: /en/stocks -> /en/login, /bn/stocks ->
      // /bn/login (which next-intl canonicalises), /stocks -> /login, or
      // /{platform}/login when the platform default is not the routing
      // default. Dropping the prefix here used to make the login page
      // negotiate Accept-Language, flipping a Bengali deep link to English
      // for the rest of the session.
      // callbackUrl is the RAW pathname (already locale-prefixed when present).
      const localePrefix =
        pathPrefix !== ""
          ? pathPrefix
          : platformLocale && platformLocale !== routing.defaultLocale
            ? `/${platformLocale}`
            : "";
      const loginUrl = new URL(`${localePrefix}/login`, request.url);
      loginUrl.searchParams.set("callbackUrl", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  // Bare path + a platform default that differs from the routing default ->
  // make the locale explicit so next-intl renders it. `as-needed` only
  // prefixes locales that are NOT routing.defaultLocale, so this is the one
  // place a platform default other than bn can take effect.
  if (platformLocale && platformLocale !== routing.defaultLocale) {
    const url = request.nextUrl.clone();
    url.pathname = `/${platformLocale}${pathname === "/" ? "" : pathname}`;
    return NextResponse.redirect(url);
  }

  return intl(request);
}

export const config = {
  // Skip API routes, the health probe, Next internals and files with dots.
  matcher: ["/((?!api|health|_next|_vercel|.*\\..*).*)"],
};
