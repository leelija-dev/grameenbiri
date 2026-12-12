import { defineRouting } from "next-intl/routing";

/**
 * Supported UI locales. `bn` is the default (client's primary language);
 * message files live in `messages/<locale>.json` at the app root.
 * Neither locale is RTL.
 */
export const routing = defineRouting({
  locales: ["bn", "en"],
  defaultLocale: "bn",
  /**
   * `as-needed`: Bengali (default) keeps clean URLs (`/login`, `/dashboard`),
   * English is prefixed (`/en/login`).
   */
  localePrefix: "as-needed",
  /**
   * Never negotiate from `Accept-Language`. The client's primary language is
   * Bengali, and a browser set to `en-US` would otherwise land on `/en/...`
   * and stay there (this is exactly what happened on grameenbiri.in).
   * English is reached only by an explicit `/en/...` URL or the picker.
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
