"use client";

import { CheckIcon, LanguagesIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "../../lib/utils";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../ui/dropdown-menu";

type LanguageOption = {
  /** ISO-ish locale tag, e.g. `bn`. */
  code: string;
  /** Display label — conventionally the endonym (never translated). */
  label: string;
};

type LanguageSwitcherProps = {
  /** The active locale code. */
  current: string;
  /** Choices to offer. */
  locales: LanguageOption[];
  /** What changing the language means — supplied by the app (locale-aware nav). */
  onChange: (locale: string) => void;
  className?: string;
};

/**
 * Compact language picker: a globe + native select. Purely presentational —
 * the app passes the locale list and the change handler, so no routing or
 * i18n library leaks into the shared chrome. The native select keeps it
 * keyboard- and screen-reader-honest with zero extra primitives.
 */
export function LanguageSwitcher({ current, locales, onChange, className }: LanguageSwitcherProps) {
  const t = useTranslations("Chrome");
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <LanguagesIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <select
        aria-label={t("language")}
        value={current}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          // Constrained below md so the longest endonym still fits inside the
          // sticky header without forcing a horizontal scroll (min-width:auto
          // on native selects otherwise sizes to their widest option).
          "h-9 min-w-0 max-w-24 cursor-pointer rounded-md border border-input bg-transparent px-2 text-sm text-foreground",
          "hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2",
          "focus-visible:ring-ring sm:max-w-none",
        )}
      >
        {locales.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export type { LanguageOption, LanguageSwitcherProps };

type LanguageMenuSubProps = {
  /** The active locale code. */
  current: string;
  /** Choices to offer. */
  locales: LanguageOption[];
  /** What changing the language means — supplied by the app (locale-aware nav). */
  onChange: (locale: string) => void;
};

/**
 * "Language" submenu for account menus — the same choices as
 * `LanguageSwitcher`, for places where a nested menu fits better than a
 * standalone control. Structurally mirrors `ThemeMenuSub` so the account
 * menu reads as one coherent block (Language, then Appearance).
 *
 * The labels are endonyms, so each is `dir="auto"` — an Arabic or Urdu name
 * must set its own direction rather than inherit the menu's.
 */
export function LanguageMenuSub({ current, locales, onChange }: LanguageMenuSubProps) {
  const t = useTranslations("Chrome");
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <LanguagesIcon aria-hidden="true" />
        <span className="flex-1">{t("language")}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {locales.map((option) => (
          <DropdownMenuItem key={option.code} onClick={() => onChange(option.code)}>
            <span className="flex-1" dir="auto">
              {option.label}
            </span>
            {current === option.code ? <CheckIcon className="size-4" aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
