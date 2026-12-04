"use client";

import { useLocale } from "next-intl";

import { LanguageSwitcher } from "@/components";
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
      onChange={(next) => router.replace(pathname, { locale: next })}
    />
  );
}
