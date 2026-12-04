import createIntlMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { routing } from "./i18n/routing";

const intl = createIntlMiddleware(routing);

/** Auth.js session cookie names (secure variant used under HTTPS). */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/**
 * Next 16 renamed the middleware convention to `proxy`.
 *
 * Two jobs, cheapest first:
 *  1. Locale negotiation (bn default, /en prefix) via next-intl.
 *  2. Auth gate: no session cookie on a protected path -> bounce to /login.
 *     This is a fast presence check ONLY - authoritative validation (registry
 *     row, revocation, permissions) happens in the (app) layout via auth().
 */
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Public paths: locale handling only.
  const isPublic =
    pathname === "/login" ||
    pathname === "/en/login" ||
    pathname.startsWith("/api/") ||
    pathname === "/health";

  if (!isPublic) {
    const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
    if (!hasSession) {
      // Preserve the locale prefix so /en/stocks -> /en/login, /stocks -> /login.
      // callbackUrl is the RAW pathname (already locale-prefixed when present).
      const localePrefix = pathname === "/en" || pathname.startsWith("/en/") ? "/en" : "";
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
