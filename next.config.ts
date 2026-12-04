import { securityHeaders } from "@/lib/security-headers";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/** i18n runtime (message loading) - Turbopack-compatible. */
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  poweredByHeader: false,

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
