import { securityHeaders } from "@/lib/security-headers";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/** i18n runtime (message loading) - Turbopack-compatible. */
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  poweredByHeader: false,

  // Separate build output for the local tester stack (docs/testing.md), so I
  // can rebuild my own .next while their instance keeps serving .next-test.
  // Unset in production -> the default .next, and the export stays a plain
  // object as Hostinger requires.
  distDir: process.env.NEXT_DIST_DIR || ".next",

  // pdfkit/fontkit pass import.meta.url (a URL) to path.* at eval time,
  // which breaks when bundled - keep them external (required at runtime).
  serverExternalPackages: ["pdfkit", "exceljs"],

  // NOTE (Hostinger): do NOT set `output: "standalone"` here - Hostinger
  // applies it itself during their build (any value we set is replaced), and
  // setting it locally breaks `next start` for prod smoke tests.

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

/** NOTE (Hostinger): config must stay a plain object export, never a function. */
export default withNextIntl(nextConfig);
