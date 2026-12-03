import createIntlMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";

import { routing } from "./i18n/routing";

const intl = createIntlMiddleware(routing);

/**
 * Next 16 renamed the middleware convention to `proxy`. Locale negotiation
 * (bn default, /en prefix) runs here for every non-API, non-file path.
 */
export default function proxy(request: NextRequest) {
  return intl(request);
}

export const config = {
  // Skip API routes, the health probe, Next internals and files with dots.
  matcher: ["/((?!api|health|_next|_vercel|.*\\..*).*)"],
};
