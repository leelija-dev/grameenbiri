"use client";

import { hasLocale, useLocale } from "next-intl";

import { LanguageSwitcher } from "@/components";
import { localeCookieAssignment } from "@/i18n/locale-cookie";
import { usePathname, useRouter } from "@/i18n/navigation";
import { LOCALE_LABELS, routing } from "@/i18n/routing";

/**
 * App-wired language picker: locale-aware navigation on change. The shared
 * chrome's LanguageSwitcher is purely presentational (it takes the list +
 * handler), so this thin wrapper is the only place routing leaks in.
 */
export function AppLanguageSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();

  return (
    <LanguageSwitcher
      current={locale}
      locales={routing.locales.map((code) => ({ code, label: LOCALE_LABELS[code] ?? code }))}
      onChange={(next) => {
        if (!hasLocale(routing.locales, next) || next === locale) return;
        // Record the pick BEFORE navigating: the request triggered below has to
        // carry it, otherwise the platform default wins and the choice is lost
        // the next time an admin changes the default (i18n/locale-cookie.ts).
        document.cookie = localeCookieAssignment({ kind: "explicit", locale: next });
        router.replace(pathname, { locale: next });
      }}
    />
  );
}
