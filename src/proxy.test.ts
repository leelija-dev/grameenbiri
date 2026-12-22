import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { LOCALE_COOKIE } from "./i18n/locale-cookie";
import proxy from "./proxy";

/**
 * Auth gate + locale preservation (PLAN §8 and the P9 fix), the platform
 * default locale (Settings → "ডিফল্ট ভাষা") and the preference cookie that
 * keeps an explicit language pick across a change to that default.
 *
 * The gate must bounce unauthenticated requests to /login while keeping the
 * ORIGINAL locale prefix in both the login URL and the callback - dropping it
 * is what used to flip a Bengali deep link to English for the whole session.
 *
 * `platformDefaultLocale` reads AppSetting from the database; it is mocked
 * here so these tests stay DB-free and can drive both possible settings.
 * `gb_locale` is read straight off the request, so each case passes it in.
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

function req(path: string, withSession = false, cookie?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (withSession) headers.cookie = SESSION;
  if (cookie) headers.cookie = [headers.cookie, cookie].filter(Boolean).join("; ");
  return new NextRequest(`http://localhost${path}`, { headers });
}

async function responseFor(path: string, withSession = false, cookie?: string) {
  return proxy(req(path, withSession, cookie));
}

async function locationOf(path: string, withSession = false, cookie?: string): Promise<string | null> {
  return (await responseFor(path, withSession, cookie)).headers.get("location");
}

/** Path of the redirect, or null when the response is not a redirect. */
async function locationPathOf(path: string, withSession = false, cookie?: string): Promise<string | null> {
  const location = await locationOf(path, withSession, cookie);
  return location === null ? null : new URL(location).pathname;
}

/**
 * Where a bare path is served FROM. next-intl rewrites internally so the url
 * in the address bar never changes - `location` alone cannot see that.
 */
async function rewriteOf(path: string, withSession = false, cookie?: string): Promise<string | null> {
  const raw = (await responseFor(path, withSession, cookie)).headers.get("x-middleware-rewrite");
  return raw === null ? null : new URL(raw).pathname;
}

/** `gb_locale` the response sets, or null when it leaves the cookie alone. */
async function preferenceSetBy(path: string, withSession = false, cookie?: string): Promise<string | null> {
  const res = await responseFor(path, withSession, cookie);
  return res.cookies.get(LOCALE_COOKIE)?.value ?? null;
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
  it("serves a bare path in the platform default WITHOUT touching the url", async () => {
    // bn is the default here, so the bare path is rewritten internally and the
    // address bar stays /stock. A /bn/ prefix would be remembered as a pick
    // and would then survive the next change to the default.
    expect(await locationOf("/stock", true)).toBeNull();
    expect(await rewriteOf("/stock", true)).toBe("/bn/stock");
    expect(await rewriteOf("/", true)).toBe("/bn");
  });

  it("follows a platform default of en on the very next request", async () => {
    // The whole point of the Settings dropdown: the url carries no state, so
    // flipping the setting is visible on the visitor's next refresh.
    platform.locale = "en";
    expect(await locationOf("/stock", true)).toBeNull();
    expect(await rewriteOf("/stock", true)).toBe("/en/stock");
    expect(await rewriteOf("/stock/movements", true)).toBe("/en/stock/movements");
    expect(await rewriteOf("/", true)).toBe("/en");
  });

  it("never re-prefixes a path that already names its locale", async () => {
    platform.locale = "en";
    // /bn/... is the NON-default locale: kept exactly as requested.
    expect(await locationOf("/bn/stock", true)).toBeNull();
    expect(await rewriteOf("/bn/stock", true)).toBeNull();
    // /en/... IS the default locale now, so `as-needed` canonicalises it to
    // the bare url - which renders English anyway.
    expect(await locationPathOf("/en/stock", true)).toBe("/stock");
  });

  it("does not localise the health probe or API routes", async () => {
    platform.locale = "en";
    expect(await locationOf("/health")).toBeNull();
    expect(await locationOf("/api/cron/reports", true)).toBeNull();
  });

  it("sends an unauthenticated bare path to the login page in one hop", async () => {
    platform.locale = "en";
    // BARE, not /en/login: /login renders the platform default itself, so
    // prefixing the bounce here would only buy an extra hop.
    expect(await locationPathOf("/stock")).toBe("/login");
    // ...and still records where to come back to.
    expect(await locationOf("/stock")).toContain("callbackUrl=%2Fstock");
  });
});

describe("the locale preference cookie (gb_locale)", () => {
  it("records the auto space a bare path renders in", async () => {
    expect(await preferenceSetBy("/stock", true)).toBe("a:bn");
    platform.locale = "en";
    expect(await preferenceSetBy("/stock", true)).toBe("a:en");
  });

  it("keeps an explicit pick on a bare path when the default changes", async () => {
    platform.locale = "en";
    // They chose Bengali earlier: an English default must not take that away.
    expect(await rewriteOf("/stock", true, "gb_locale=e:bn")).toBe("/bn/stock");
    // The pick is already recorded - no need to rewrite the cookie.
    expect(await preferenceSetBy("/stock", true, "gb_locale=e:bn")).toBeNull();
  });

  it("keeps an explicit pick on its prefixed path", async () => {
    platform.locale = "en";
    expect(await locationOf("/bn/stock", true, "gb_locale=e:bn")).toBeNull();
    expect(await preferenceSetBy("/bn/stock", true, "gb_locale=e:bn")).toBeNull();
  });

  it("follows a default change instead of keeping an AUTO prefix", async () => {
    // Auto-browsing /bn/... while Bengali was the default: that prefix was
    // generated for them, never chosen, so a new default has to win.
    platform.locale = "bn";
    expect(await locationOf("/bn/stock", true, "gb_locale=a:bn")).toBeNull();

    platform.locale = "en";
    expect(await locationPathOf("/bn/stock", true, "gb_locale=a:bn")).toBe("/stock");
    expect(await preferenceSetBy("/bn/stock", true, "gb_locale=a:bn")).toBe("a:en");
  });

  it("believes a locale link sent to an auto visitor", async () => {
    // Someone shared /bn/stock with a visitor who was browsing English: do
    // NOT bounce them to the default - and remember it as a real pick.
    platform.locale = "en";
    expect(await locationOf("/bn/stock", true, "gb_locale=a:en")).toBeNull();
    expect(await preferenceSetBy("/bn/stock", true, "gb_locale=a:en")).toBe("e:bn");
  });

  it("treats a prefixed path with no cookie at all as a deliberate pick", async () => {
    platform.locale = "en";
    expect(await locationOf("/bn/stock", true)).toBeNull();
    expect(await preferenceSetBy("/bn/stock", true)).toBe("e:bn");
  });

  it("never lets a background prefetch rewrite the pick", async () => {
    // The visitor picked English; the app shell then prefetches its /bn/ nav
    // links (Next-Router-Prefetch: 1). Those must serve the url's locale but
    // leave gb_locale alone - otherwise one hover silently drags an explicit
    // e:en pick back to Bengali (08-locale's English switch failed this way).
    const prefetch = new NextRequest("http://localhost/bn/stock", {
      headers: { cookie: `${SESSION}; gb_locale=e:en`, "next-router-prefetch": "1" },
    });
    const res = await proxy(prefetch);
    expect(res.cookies.get(LOCALE_COOKIE)?.value ?? null).toBeNull();
    // The pick is still read for rendering: bn wins for this prefetch...
    expect(res.headers.get("x-middleware-rewrite")).toBeNull(); // /bn/ is kept as-is

    // ...and a REAL navigation to the same url still moves it.
    expect(await preferenceSetBy("/bn/stock", true, "gb_locale=e:en")).toBe("e:bn");
  });
});
