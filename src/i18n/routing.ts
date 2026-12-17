import { defineRouting } from "next-intl/routing";

/**
 * Supported UI locales. `en` is the default; message files live in
 * `messages/<locale>.json` at the app root. Neither locale is RTL.
 *
 * NOTE: this is the compile-time default - the URL space. The RUNTIME default
 * (Settings → "ডিফল্ট ভাষা", `AppSetting.defaultLocale`) decides what a bare
 * URL renders; see i18n/platform-locale.ts and the proxy. English is what a
 * bare URL shows unless an admin says otherwise, so Bengali lives at `/bn/...`.
 */
export const routing = defineRouting({
  locales: ["bn", "en"],
  defaultLocale: "en",
  /**
   * `as-needed`: English (default) keeps clean URLs (`/login`, `/dashboard`),
   * Bengali is prefixed (`/bn/login`).
   */
  localePrefix: "as-needed",
  /**
   * Never negotiate from `Accept-Language`. A browser set to `bn-BD` would
   * otherwise land on `/bn/...` and stay there (this is exactly what happened
   * on grameenbiri.in). Bengali is reached only by an explicit `/bn/...` URL,
   * the picker, or the platform default.
   */
  localeDetection: false,
  /**
   * No `NEXT_LOCALE` cookie.
   *
   * With `localeDetection: false` above, `resolveLocale` never READS this
   * cookie (both Prio 2 and Prio 3 are gated on the flag), so writing it
   * buys nothing - but `syncCookie` still calls
   * `getAcceptLanguageLocale()` to decide whether to set it, and that call
   * is NOT gated. It is the one remaining path into
   * `@formatjs/intl-localematcher`'s O(n^2) accept-language matching, which
   * a long `Accept-Language` header turns into a cheap DoS (fixed upstream
   * in next-intl 4.16.3 / intl-localematcher 0.10). Disabling the cookie
   * removes the call site outright.
   */
  localeCookie: false,
});

/** Endonyms - each language in its own script; never translated. */
export const LOCALE_LABELS: Record<string, string> = {
  bn: "বাংলা",
  en: "English",
};

/** Locales rendered right-to-left (bn/en are LTR; seam for future RTL locales). */
const RTL_LOCALES = new Set<string>([]);

/** The locale union this build supports - `"bn" | "en"`. */
export type AppLocale = (typeof routing.locales)[number];

export function isRtlLocale(locale: string): boolean {
  return RTL_LOCALES.has(locale);
}

/**
 * Prefix a root-relative href for `locale` (default locale stays bare).
 * Use for raw hrefs handed to shared chrome; app-level `Link` from
 * `@/i18n/navigation` prefixes automatically.
 */
export function localizeHref(href: string, locale: string): string {
  const path = href.startsWith("/") ? href : `/${href}`;
  return locale === routing.defaultLocale ? path : `/${locale}${path}`;
}

/** Strip an existing locale prefix from a root-relative href. */
export function unlocalizeHref(href: string): string {
  for (const locale of routing.locales) {
    if (href === `/${locale}`) return "/";
    if (href.startsWith(`/${locale}/`)) return href.slice(locale.length + 1);
  }
  return href;
}
