import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import proxy from "./proxy";

/**
 * Auth gate + locale preservation (PLAN §8, and the P9 fix).
 *
 * The gate must bounce unauthenticated requests to /login while keeping the
 * ORIGINAL locale prefix in both the login URL and the callback - dropping it
 * is what used to flip a Bengali deep link to English for the whole session,
 * because the login page then negotiated from Accept-Language.
 */

const SESSION = "authjs.session-token=abc";

function req(path: string, withSession = false): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    headers: withSession ? { cookie: SESSION } : {},
  });
}

function locationOf(path: string, withSession = false): string | null {
  const res = proxy(req(path, withSession));
  return res.headers.get("location");
}

describe("unauthenticated requests are gated", () => {
  it("bounces a bare path to /login with the path as callback", () => {
    const loc = locationOf("/stock");
    expect(loc).toContain("/login?");
    expect(loc).toContain("callbackUrl=%2Fstock");
  });

  it("keeps deep paths in the callback", () => {
    const loc = locationOf("/stock/movements");
    expect(loc).toContain("callbackUrl=%2Fstock%2Fmovements");
  });

  it("PRESERVES the bn prefix (the P9 locale fix)", () => {
    const loc = locationOf("/bn/stock");
    // The gate must emit /bn/login - not /login, which is what used to trigger
    // Accept-Language negotiation and flip the session to English.
    expect(loc).toContain("/bn/login?");
    expect(loc).toContain("callbackUrl=%2Fbn%2Fstock");
  });

  it("keeps the en prefix", () => {
    const loc = locationOf("/en/stock");
    expect(loc).toContain("/en/login?");
    expect(loc).toContain("callbackUrl=%2Fen%2Fstock");
  });

  it("gates admin routes too", () => {
    expect(locationOf("/bn/admin/users")).toContain("callbackUrl=%2Fbn%2Fadmin%2Fusers");
  });
});

describe("public paths are not gated", () => {
  it.each(["/login", "/en/login", "/bn/login", "/health", "/api/cron/reports"])(
    "does not bounce %s to the auth gate",
    (path) => {
      // next-intl may still canonicalise the locale (/bn/login -> /login while
      // setting NEXT_LOCALE=bn, per its as-needed config); what must not
      // happen is OUR gate adding a callbackUrl, which would loop.
      const loc = locationOf(path);
      if (loc !== null) expect(loc).not.toContain("callbackUrl");
    },
  );
});

describe("authenticated requests pass", () => {
  it.each(["/stock", "/bn/stock", "/en/stock", "/bn/admin/users"])(
    "does not bounce %s when a session cookie is present",
    (path) => {
      // Same caveat as public paths: next-intl canonicalises /bn/x -> /x
      // (as-needed), so a redirect without callbackUrl is locale handling,
      // not our auth gate.
      const loc = locationOf(path, true);
      if (loc !== null) expect(loc).not.toContain("callbackUrl");
    },
  );

  it("does not bounce a deep link when a session cookie is present", () => {
    const loc = locationOf("/bn/registers/abc/def", true);
    if (loc !== null) expect(loc).not.toContain("callbackUrl");
  });
});
