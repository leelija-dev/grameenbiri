"use client";

import { ChevronDownIcon, LogOutIcon, MenuIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Avatar, AvatarFallback } from "../ui/avatar";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { ThemeMenuSub } from "../ui/theme-toggle";
import { AppSearch } from "./app-search";
import { NavBrand } from "./nav-brand";
import type { NavSearchItem } from "./nav-utils";
import { NotificationBell } from "./notification-bell";
import type { AppNotification, AppUser, FormAction } from "./types";
import { initialsOf } from "./user-card";

type AppHeaderNotifications = {
  unreadCount: number;
  items: AppNotification[];
  viewAllHref?: string;
  onMarkAllRead?: FormAction;
};

type AppHeaderProps = {
  user: AppUser;
  signOut: FormAction;
  brandHref: string;
  brandName?: string;
  brandLogoSrc?: string | null;
  searchItems: NavSearchItem[];
  /** Override the nav-search placeholder (per-app copy). */
  searchPlaceholder?: string;
  notifications?: AppHeaderNotifications;
  /** Language picker slot (app supplies the wired component). */
  language?: ReactNode;
  /** Leading slot before the search (e.g. a scope/branch selector). */
  leading?: ReactNode;
  /** Trailing slot after the notifications bell (e.g. a help button). */
  help?: ReactNode;
  onOpenMenu: () => void;
};

function AppHeader({
  user,
  signOut,
  brandHref,
  brandName,
  brandLogoSrc,
  searchItems,
  searchPlaceholder,
  notifications,
  language,
  leading,
  help,
  onOpenMenu,
}: AppHeaderProps) {
  const t = useTranslations("Chrome");
  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b border-border bg-background px-3 md:gap-3 md:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        aria-label={t("openNav")}
        onClick={onOpenMenu}
      >
        <MenuIcon aria-hidden="true" />
      </Button>

      <div className="flex min-w-0 flex-1 items-center justify-center md:hidden">
        <NavBrand href={brandHref} name={brandName} logoSrc={brandLogoSrc} />
      </div>

      {leading}

      <AppSearch
        items={searchItems}
        placeholder={searchPlaceholder}
        className="hidden min-w-0 flex-1 md:block"
      />

      {/* No min-w-0: this group keeps its content width (avatar + bell) and
          the search box absorbs the shrink instead - otherwise the shrink-0
          user card hangs past the viewport at narrow desktop widths. */}
      <div className="ms-auto flex items-center gap-2 md:gap-3">
        {notifications ? <NotificationBell {...notifications} /> : null}
        {help}
        <UserMenu user={user} signOut={signOut} language={language} />
      </div>
    </header>
  );
}

/**
 * The avatar menu.
 *
 * `language` lives here rather than in the header bar: the picker is 107px
 * wide, which pushed the bar past the viewport on phones (the avatar is
 * `shrink-0`, so it was the element visibly hanging off the edge). Language
 * is a preference exactly like theme, so both sit together in this menu.
 */
function UserMenu({
  user,
  signOut,
  language,
}: {
  user: AppUser;
  signOut: FormAction;
  language?: ReactNode;
}) {
  const t = useTranslations("Chrome");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" className="h-10 gap-2 rounded-full px-2" />}
      >
        <Avatar size="sm">
          <AvatarFallback>{initialsOf(user.name)}</AvatarFallback>
        </Avatar>
        <span className="hidden flex-col items-start leading-tight md:flex">
          <span className="max-w-32 truncate text-sm font-medium text-foreground">{user.name}</span>
          <span className="text-xs text-muted-foreground">{user.roleLabel}</span>
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <p className="text-sm font-medium text-foreground">{user.name}</p>
            <p className="text-xs text-muted-foreground">{user.roleLabel}</p>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {language}
        <ThemeMenuSub />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void signOut(new FormData())}>
          <LogOutIcon aria-hidden="true" />
          <span>{t("signOut")}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type { AppHeaderNotifications, AppHeaderProps };
export { AppHeader };
