"use client";

import { cn } from "cn";
import { CheckIcon, MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";

const THEME_OPTIONS = [
  { value: "light", labelKey: "themeLight", icon: SunIcon },
  { value: "dark", labelKey: "themeDark", icon: MoonIcon },
  { value: "system", labelKey: "themeSystem", icon: MonitorIcon },
] as const;

type ThemeToggleProps = {
  className?: string;
};

function ThemeToggle({ className }: ThemeToggleProps) {
  const t = useTranslations("Chrome");
  const { theme, setTheme } = useTheme();
  const active = theme ?? "system";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("switchTheme")}
            className={cn("relative", className)}
          />
        }
      >
        <SunIcon className="size-4 scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
        <MoonIcon className="absolute size-4 scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {THEME_OPTIONS.map(({ value, labelKey, icon: Icon }) => (
          <DropdownMenuItem key={value} onClick={() => setTheme(value)}>
            <Icon className="size-4" />
            <span className="flex-1">{t(labelKey)}</span>
            {active === value && <CheckIcon className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * "Appearance" submenu for account menus — same choices as `ThemeToggle`,
 * for places where a nested menu fits better than a standalone icon button.
 */
function ThemeMenuSub() {
  const t = useTranslations("Chrome");
  const { theme, setTheme } = useTheme();
  const active = theme ?? "system";

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <PaletteIcon aria-hidden="true" />
        <span className="flex-1">{t("appearance")}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {THEME_OPTIONS.map(({ value, labelKey, icon: Icon }) => (
          <DropdownMenuItem key={value} onClick={() => setTheme(value)}>
            <Icon className="size-4" />
            <span className="flex-1">{t(labelKey)}</span>
            {active === value && <CheckIcon className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export type { ThemeToggleProps };
export { ThemeMenuSub, ThemeToggle };
