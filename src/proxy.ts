import createIntlMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { routing, unlocalizeHref } from "./i18n/routing";

const intl = createIntlMiddleware(routing);

/** Auth.js session cookie names (secure variant used under HTTPS). */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/**
 * Next 16 renamed the middleware convention to `proxy`.
 *
 * Two jobs, cheapest first:
 *  1. Locale handling (bn default, /en prefix) via next-intl. Locale
 *     detection is OFF (see i18n/routing.ts), so a bare path is always bn
 *     and an explicit /en prefix always wins.
 *  2. Auth gate: no session cookie on a protected path -> bounce to /login.
 *     This is a fast presence check ONLY - authoritative validation (registry
 *     row, revocation, permissions) happens in the (app) layout via auth().
 */
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Public paths: locale handling only. `as-needed` makes Bengali bare, but a
  // user may still land on /bn/login (bookmarked, typed, or handed over by the
  // auth gate) - match the login page on any locale prefix, or the gate would
  // bounce a public page to itself with a callback loop.
  const barePath = unlocalizeHref(pathname);
  const isPublic = barePath === "/login" || pathname.startsWith("/api/") || pathname === "/health";

  if (!isPublic) {
    const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
    if (!hasSession) {
      // Preserve the locale prefix: /en/stocks -> /en/login, /bn/stocks ->
      // /bn/login (which next-intl canonicalises to /login while setting
      // NEXT_LOCALE=bn), /stocks -> /login. Dropping the bn prefix here made
      // the login page negotiate Accept-Language instead, flipping a Bengali
      // deep link to English for the rest of the session.
      // callbackUrl is the RAW pathname (already locale-prefixed when present).
      const localePrefix =
        pathname === "/en" || pathname.startsWith("/en/")
          ? "/en"
          : pathname === "/bn" || pathname.startsWith("/bn/")
            ? "/bn"
            : "";
      const loginUrl = new URL(`${localePrefix}/login`, request.url);
      loginUrl.searchParams.set("callbackUrl", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return intl(request);
}

export const config = {
  // Skip API routes, the health probe, Next internals and files with dots.
  matcher: ["/((?!api|health|_next|_vercel|.*\\..*).*)"],
};
