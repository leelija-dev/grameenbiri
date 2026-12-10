import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import proxy from "./proxy";

/**
 * Auth gate + locale preservation (PLAN §8, and the P9 fix), plus the platform
 * default locale (Settings → "ডিফল্ট ভাষা").
 *
 * The gate must bounce unauthenticated requests to /login while keeping the
 * ORIGINAL locale prefix in both the login URL and the callback - dropping it
 * is what used to flip a Bengali deep link to English for the whole session.
 *
 * `platformDefaultLocale` reads AppSetting from the database; it is mocked
 * here so these tests stay DB-free and can drive both possible settings.
 */
const platform = vi.hoisted(() => ({ locale: "bn" }));

vi.mock("./i18n/platform-locale", () => ({
  platformDefaultLocale: async () => platform.locale,
  resetPlatformLocaleCache: () => {},
}));

const SESSION = "authjs.session-token=abc";

beforeEach(() => {
  platform.locale = "bn";
});

function req(path: string, withSession = false): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    headers: withSession ? { cookie: SESSION } : {},
  });
}

async function locationOf(path: string, withSession = false): Promise<string | null> {
  const res = await proxy(req(path, withSession));
  return res.headers.get("location");
}

describe("unauthenticated requests are gated", () => {
  it("bounces a bare path to /login with the path as callback", async () => {
    const loc = await locationOf("/stock");
    expect(loc).toContain("/login?");
    expect(loc).toContain("callbackUrl=%2Fstock");
  });

  it("keeps deep paths in the callback", async () => {
    const loc = await locationOf("/stock/movements");
    expect(loc).toContain("callbackUrl=%2Fstock%2Fmovements");
  });

  it("PRESERVES the bn prefix (the P9 locale fix)", async () => {
    const loc = await locationOf("/bn/stock");
    // The gate must emit /bn/login - not /login, which is what used to trigger
    // Accept-Language negotiation and flip the session to English.
    expect(loc).toContain("/bn/login?");
    expect(loc).toContain("callbackUrl=%2Fbn%2Fstock");
  });

  it("keeps the en prefix", async () => {
    const loc = await locationOf("/en/stock");
    expect(loc).toContain("/en/login?");
    expect(loc).toContain("callbackUrl=%2Fen%2Fstock");
  });

  it("gates admin routes too", async () => {
    expect(await locationOf("/bn/admin/users")).toContain("callbackUrl=%2Fbn%2Fadmin%2Fusers");
  });
});

describe("public paths are not gated", () => {
  it.each(["/login", "/en/login", "/bn/login", "/health", "/api/cron/reports"])(
    "does not bounce %s to the auth gate",
    async (path) => {
      // next-intl may still canonicalise the locale (/bn/login -> /login while
      // setting NEXT_LOCALE=bn, per its as-needed config); what must not
      // happen is OUR gate adding a callbackUrl, which would loop.
      const loc = await locationOf(path);
      if (loc !== null) expect(loc).not.toContain("callbackUrl");
    },
  );
});

describe("authenticated requests pass", () => {
  it.each(["/stock", "/bn/stock", "/en/stock", "/bn/admin/users"])(
    "does not bounce %s when a session cookie is present",
    async (path) => {
      // Same caveat as public paths: next-intl canonicalises /bn/x -> /x
      // (as-needed), so a redirect without callbackUrl is locale handling,
      // not our auth gate.
      const loc = await locationOf(path, true);
      if (loc !== null) expect(loc).not.toContain("callbackUrl");
    },
  );

  it("does not bounce a deep link when a session cookie is present", async () => {
    const loc = await locationOf("/bn/registers/abc/def", true);
    if (loc !== null) expect(loc).not.toContain("callbackUrl");
  });
});

describe("platform default locale (AppSetting.defaultLocale)", () => {
  it("leaves bare paths alone when the platform default is bn", async () => {
    // bn IS the routing default, so `as-needed` keeps the URL bare.
    const loc = await locationOf("/stock", true);
    expect(loc === null || !loc.includes("/bn/")).toBe(true);
  });

  it("redirects a bare path to the platform default when it is en", async () => {
    platform.locale = "en";
    expect(await locationOf("/stock", true)).toContain("/en/stock");
    expect(await locationOf("/stock/movements", true)).toContain("/en/stock/movements");
  });

  it("makes the root path explicit too", async () => {
    platform.locale = "en";
    expect(await locationOf("/", true)).toContain("/en");
  });

  it("never re-prefixes a path that already names its locale", async () => {
    platform.locale = "en";
    // A null location means "no redirect at all", which is what we want.
    const en = await locationOf("/en/stock", true);
    expect(en === null || !en.includes("/en/en/")).toBe(true);
    const bn = await locationOf("/bn/stock", true);
    expect(bn === null || !bn.includes("/en/")).toBe(true);
  });

  it("does not localise the health probe or API routes", async () => {
    platform.locale = "en";
    expect(await locationOf("/health")).toBeNull();
    expect(await locationOf("/api/cron/reports", true)).toBeNull();
  });

  it("sends an unauthenticated bare path to the platform login in one hop", async () => {
    platform.locale = "en";
    const loc = await locationOf("/stock");
    expect(loc).toContain("/en/login?");
    // ...and still records where to come back to.
    expect(loc).toContain("callbackUrl=%2Fstock");
  });
});
