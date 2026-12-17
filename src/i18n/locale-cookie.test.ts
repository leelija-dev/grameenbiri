import { describe, expect, it } from "vitest";

import {
  LOCALE_COOKIE,
  localeCookieAssignment,
  parseLocalePreference,
  resolveLocale,
  serializeLocalePreference,
} from "./locale-cookie";

/**
 * i18n/locale-cookie.ts - the whole locale story in one pure function.
 *
 * Two invariants are being pinned down here:
 *  1. a visitor who expressed NO preference follows the platform default on
 *     every request (that is what makes a Settings change take effect on the
 *     next refresh instead of being stuck behind a url prefix);
 *  2. a visitor who DID express one keeps it across a change to that default.
 */

describe("parseLocalePreference", () => {
  it("reads both states", () => {
    expect(parseLocalePreference("a:bn")).toEqual({ kind: "auto", locale: "bn" });
    expect(parseLocalePreference("e:en")).toEqual({ kind: "explicit", locale: "en" });
  });

  it.each([undefined, "", "bn", "x:bn", "a:xx", "a:", "e:BN", "garbage"])(
    "rejects %s",
    (raw) => {
      expect(parseLocalePreference(raw)).toBeNull();
    },
  );

  it("round-trips through the serializer", () => {
    const preference = { kind: "explicit", locale: "bn" } as const;
    expect(parseLocalePreference(serializeLocalePreference(preference))).toEqual(preference);
  });
});

describe("resolveLocale - a bare path", () => {
  it("follows the live platform default", () => {
    expect(resolveLocale({ defaultLocale: "en", prefix: null, preference: null })).toEqual({
      locale: "en",
      redirectToBare: false,
      preference: { kind: "auto", locale: "en" },
    });
    // ...including a visitor whose recorded auto space is the OLD default.
    expect(
      resolveLocale({ defaultLocale: "bn", prefix: null, preference: { kind: "auto", locale: "en" } }),
    ).toMatchObject({ locale: "bn", redirectToBare: false });
  });

  it("honours an explicit pick over the default", () => {
    expect(
      resolveLocale({ defaultLocale: "en", prefix: null, preference: { kind: "explicit", locale: "bn" } }),
    ).toEqual({ locale: "bn", redirectToBare: false, preference: null });
  });
});

describe("resolveLocale - a prefixed path", () => {
  it("believes one that arrives with no cookie at all", () => {
    // A bookmark, a shared link, a typed url: the prefix is the only signal.
    expect(resolveLocale({ defaultLocale: "en", prefix: "bn", preference: null })).toEqual({
      locale: "bn",
      redirectToBare: false,
      preference: { kind: "explicit", locale: "bn" },
    });
  });

  it("keeps an explicit pick on its own prefix whatever the default is", () => {
    for (const defaultLocale of ["en", "bn"] as const) {
      expect(
        resolveLocale({ defaultLocale, prefix: "bn", preference: { kind: "explicit", locale: "bn" } }),
      ).toEqual({ locale: "bn", redirectToBare: false, preference: null });
    }
  });

  it("lets the url move an explicit pick", () => {
    // They followed a link to the other language: the url wins, and the pick
    // moves with it so the next bare path agrees.
    expect(
      resolveLocale({ defaultLocale: "en", prefix: "en", preference: { kind: "explicit", locale: "bn" } }),
    ).toEqual({ locale: "en", redirectToBare: false, preference: { kind: "explicit", locale: "en" } });
  });

  it("keeps an auto visitor in their space while it is still the default", () => {
    expect(
      resolveLocale({ defaultLocale: "bn", prefix: "bn", preference: { kind: "auto", locale: "bn" } }),
    ).toEqual({ locale: "bn", redirectToBare: false, preference: { kind: "auto", locale: "bn" } });
  });

  it("drops an auto visitor onto the bare path when the default moves", () => {
    // THE BUG: this prefix was generated for them, never chosen - following
    // the new default is the whole point of the setting.
    expect(
      resolveLocale({ defaultLocale: "en", prefix: "bn", preference: { kind: "auto", locale: "bn" } }),
    ).toEqual({ locale: "en", redirectToBare: true, preference: { kind: "auto", locale: "en" } });
  });

  it("treats a step out of the auto space as a pick", () => {
    expect(
      resolveLocale({ defaultLocale: "en", prefix: "bn", preference: { kind: "auto", locale: "en" } }),
    ).toEqual({ locale: "bn", redirectToBare: false, preference: { kind: "explicit", locale: "bn" } });
  });
});

describe("localeCookieAssignment", () => {
  it("builds a document.cookie string carrying the pick", () => {
    const header = localeCookieAssignment({ kind: "explicit", locale: "bn" });
    expect(header).toContain(`${LOCALE_COOKIE}=e:bn`);
    expect(header).toContain("Path=/");
    expect(header).toContain("SameSite=Lax");
  });
});
