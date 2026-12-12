"use client";

import { cn } from "cn";
import { MoreHorizontalIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../ui/sheet";
import { NavBrand } from "./nav-brand";
import { isItemActive, tabBarEntries } from "./nav-utils";
import { SidebarNav } from "./sidebar-nav";
import type { AppUser, FormAction, SidebarNavItem } from "./types";
import { UserCard } from "./user-card";

type MobileNavSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: SidebarNavItem[];
  user: AppUser;
  signOut: FormAction;
  brandHref: string;
  brandName?: string;
  brandLogoSrc?: string | null;
  /** Attribution line above the user card — mirrors the desktop sidebar. */
  footerNote?: ReactNode;
};

function MobileNavSheet({
  open,
  onOpenChange,
  items,
  user,
  signOut,
  brandHref,
  brandName,
  brandLogoSrc,
  footerNote,
}: MobileNavSheetProps) {
  const t = useTranslations("Chrome");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        showCloseButton
        className="w-[19rem] max-w-[85vw] gap-0 p-0 sm:max-w-[19rem]"
      >
        <SheetTitle className="sr-only">{t("navTitle")}</SheetTitle>
        <SheetDescription className="sr-only">{t("navDescription")}</SheetDescription>
        <div className="flex h-full flex-col">
          <div className="flex h-16 shrink-0 items-center border-b border-border px-4">
            <NavBrand
              href={brandHref}
              name={brandName}
              logoSrc={brandLogoSrc}
              onNavigate={() => onOpenChange(false)}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SidebarNav
              items={items}
              label={t("menuNavigation")}
              onNavigate={() => onOpenChange(false)}
            />
          </div>
          <div className="shrink-0 border-t border-border">
            {footerNote ? (
              <p className="px-4 pt-2 text-center text-xs text-muted-foreground">{footerNote}</p>
            ) : null}
            <UserCard user={user} signOut={signOut} showThemeToggle />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

type MobileTabBarProps = {
  items: SidebarNavItem[];
  onOpenMore: () => void;
};

function MobileTabBar({ items, onOpenMore }: MobileTabBarProps) {
  const t = useTranslations("Chrome");
  const pathname = usePathname();
  const { tabs, hasMore } = tabBarEntries(items);

  return (
    <nav
      aria-label={t("primaryNav")}
      className="sticky bottom-0 z-30 flex border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((item) => {
        const Icon = item.icon;
        const active = isItemActive(pathname, item);
        return (
          <Link
            key={item.href}
            href={item.href ?? "#"}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg px-1 py-2 text-[10px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon className="size-5" aria-hidden="true" /> : null}
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
      {hasMore ? (
        <button
          type="button"
          onClick={onOpenMore}
          className="flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[10px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <MoreHorizontalIcon className="size-5" aria-hidden="true" />
          <span>{t("moreTab")}</span>
        </button>
      ) : null}
    </nav>
  );
}

export type { MobileNavSheetProps, MobileTabBarProps };
export { MobileNavSheet, MobileTabBar };
