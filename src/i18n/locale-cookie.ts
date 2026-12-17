import { hasLocale } from "next-intl";

import { routing, type AppLocale } from "./routing";

/**
 * The visitor's remembered language - one cookie, two states:
 *
 *  - `a:<locale>` AUTO: "I have expressed no preference; I am browsing the url
 *    space of <locale>". Written whenever a request resolves to the platform
 *    default. It exists so a later `/bn/...` visit can be told apart from a
 *    link the visitor actually followed: an auto-generated prefix always
 *    matches the auto space, so it never turns into a preference.
 *  - `e:<locale>` EXPLICIT: a pick that must survive a change to the platform
 *    default. Written by the language picker, and by landing on a prefixed url
 *    that is NOT the auto space (someone sent me `/bn/stock` - I want Bengali).
 *
 * WHY A COOKIE AT ALL: the platform default only governs visitors who have
 * expressed no preference. Without a marker, a visitor who clicked into
 * `/bn/...` while Bengali was the default would be indistinguishable from one
 * who just followed a shared Bengali link - so either a settings change would
 * silently drag them to English (the bug), or their pick would be lost.
 *
 * The value is not sensitive: no HttpOnly (the picker writes it from
 * `document.cookie` BEFORE the navigation that has to carry it).
 */
export const LOCALE_COOKIE = "gb_locale";

/** ~1 year; browsers cap client cookies at ~400 days anyway. */
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type LocalePreference =
  | { kind: "auto"; locale: AppLocale }
  | { kind: "explicit"; locale: AppLocale };

/** `gb_locale` -> preference, or null when absent / malformed / unknown locale. */
export function parseLocalePreference(raw: string | undefined): LocalePreference | null {
  if (!raw || raw.length < 3 || raw[1] !== ":") return null;
  const kind = raw[0];
  const locale = raw.slice(2);
  if (kind !== "a" && kind !== "e") return null;
  if (!hasLocale(routing.locales, locale)) return null;
  return { kind: kind === "a" ? "auto" : "explicit", locale };
}

export function serializeLocalePreference(preference: LocalePreference): string {
  return `${preference.kind === "auto" ? "a" : "e"}:${preference.locale}`;
}

/**
 * `document.cookie` assignment for the picker. The pick has to be on the wire
 * BEFORE `router.replace` fires, otherwise the navigation it triggers would be
 * resolved as if no pick had been made.
 */
export function localeCookieAssignment(preference: LocalePreference): string {
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  return (
    `${LOCALE_COOKIE}=${serializeLocalePreference(preference)}` +
    `; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`
  );
}

export type LocaleResolution = {
  /** The locale this request must render. */
  locale: AppLocale;
  /**
   * The url names a locale that no longer matches what it should be (the
   * platform default changed under an auto visitor) -> send them to the bare
   * url, which re-resolves from scratch.
   */
  redirectToBare: boolean;
  /**
   * The preference to persist. `null` = leave the cookie alone; otherwise the
   * caller writes it when it differs from what the request carried.
   */
  preference: LocalePreference | null;
};

/**
 * Decide what a request renders.
 *
 *  - BARE url: an explicit pick wins, otherwise the LIVE platform default.
 *    Nothing is cached across requests here, so a Settings change shows up on
 *    the visitor's very next refresh.
 *  - PREFIXED url: an explicit pick or a cold visit (no cookie at all) is
 *    believed; an auto visitor stays in their space while it still equals the
 *    default and follows the default when it does not.
 */
export function resolveLocale(args: {
  /** `AppSetting.defaultLocale` - the platform default, read fresh. */
  defaultLocale: AppLocale;
  /** Locale named by the path prefix, or null for a bare path. */
  prefix: AppLocale | null;
  /** Parsed `gb_locale`, or null when there is none. */
  preference: LocalePreference | null;
}): LocaleResolution {
  const { defaultLocale, prefix, preference } = args;

  // --- Bare path: no preference in the url itself. -------------------------
  if (prefix === null) {
    if (preference?.kind === "explicit") {
      return { locale: preference.locale, redirectToBare: false, preference: null };
    }
    return {
      locale: defaultLocale,
      redirectToBare: false,
      preference: { kind: "auto", locale: defaultLocale },
    };
  }

  // --- Prefixed path, no cookie at all: a bookmark, a shared link, a typed
  // url. The only signal we have - believe it and remember it. --------------
  if (preference === null) {
    return { locale: prefix, redirectToBare: false, preference: { kind: "explicit", locale: prefix } };
  }

  // --- Prefixed path with an explicit pick: the url wins if it disagrees
  // (you cannot fight a url the visitor followed) and the pick moves with it.
  if (preference.kind === "explicit") {
    return {
      locale: prefix,
      redirectToBare: false,
      preference: preference.locale === prefix ? null : { kind: "explicit", locale: prefix },
    };
  }

  // --- Prefixed path for an AUTO visitor. ---------------------------------
  if (preference.locale === prefix) {
    // Still the space we put them in. It equals the default -> keep it (no
    // redirect churn); the default moved on -> follow it via the bare url.
    const stale = prefix !== defaultLocale;
    return {
      locale: stale ? defaultLocale : prefix,
      redirectToBare: stale,
      preference: { kind: "auto", locale: defaultLocale },
    };
  }

  // They left the auto space on purpose: a real pick.
  return { locale: prefix, redirectToBare: false, preference: { kind: "explicit", locale: prefix } };
}
