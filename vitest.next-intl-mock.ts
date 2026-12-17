import { createRequire } from "node:module";

/**
 * Test double for `next-intl` (wired via `resolve.alias` in vitest.config.mts,
 * exact match only so `next-intl/server` keeps resolving normally).
 *
 * Components render real labels (t("showPassword") -> "Show password"), so
 * the double resolves against the real English messages - tests would
 * otherwise need a provider the components deliberately do not own.
 */
const require = createRequire(import.meta.url);
const messages = require("./messages/en.json") as Record<string, Record<string, string>>;

export function useTranslations(namespace = "") {
  return (key: string, values?: Record<string, unknown>): string => {
    let text = messages[namespace]?.[key] ?? key;
    if (values) {
      for (const [name, value] of Object.entries(values)) {
        text = text.split(`{${name}}`).join(String(value));
      }
    }
    return text;
  };
}

export function useLocale(): string {
  return "en";
}

/** Mirrors use-intl's type guard: is this candidate one of our locales? */
export function hasLocale<LocaleType extends string>(
  locales: ReadonlyArray<LocaleType>,
  candidate: unknown,
): candidate is LocaleType {
  return locales.includes(candidate as LocaleType);
}
