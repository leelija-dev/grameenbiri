import { securityHeaders } from "@/lib/security-headers";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/** i18n runtime (message loading) - Turbopack-compatible. */
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  poweredByHeader: false,

  /**
   * Hostinger forces standalone output for `next` apps; setting it here keeps
   * local `pnpm build` output identical to production.
   */
  output: "standalone",

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

/** NOTE (Hostinger): config must stay a plain object export, never a function. */
export default withNextIntl(nextConfig);
