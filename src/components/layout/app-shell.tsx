"use client";

import { cn } from "cn";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { AppHeader, type AppHeaderNotifications } from "./app-header";
import { AppSidebar } from "./app-sidebar";
import { MobileNavSheet, MobileTabBar } from "./mobile-nav";
import { flattenNav } from "./nav-utils";
import type { AppUser, FormAction, SidebarNavItem } from "./types";

type AppShellProps = {
  nav: SidebarNavItem[];
  user: AppUser;
  signOut: FormAction;
  /** Where the brand mark links to (the area's home). */
  brandHref: string;
  /** Brand name override (defaults to "Grameen Biri"). */
  brandName?: string;
  /** Uploaded brand logo URL; falls back to the hex mark when null. */
  brandLogoSrc?: string | null;
  /** Small attribution line at the sidebar foot (e.g. "Powered by Grameen Biri"). */
  footerNote?: ReactNode;
  /** Override the nav-search placeholder (per-app copy). */
  searchPlaceholder?: string;
  notifications?: AppHeaderNotifications;
  /** Language picker slot (app supplies the wired component). */
  language?: ReactNode;
  /** Header leading slot (e.g. a scope/branch selector) — see AppHeader. */
  leading?: ReactNode;
  /** Header trailing slot after the bell (e.g. a help button). */
  help?: ReactNode;
  children?: ReactNode;
  className?: string;
};

const SIDEBAR_STORAGE_KEY = "Grameen Biri.sidebar.collapsed";

function AppShell({
  nav,
  user,
  signOut,
  brandHref,
  brandName,
  brandLogoSrc,
  footerNote,
  searchPlaceholder,
  notifications,
  language,
  leading,
  help,
  children,
  className,
}: AppShellProps) {
  const t = useTranslations("Chrome");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Collapsed is a per-device preference; start expanded so SSR HTML matches
  // the first client render, then sync from storage.
  useEffect(() => {
    try {
      // Hydration-safe: default is SSR-rendered, this upgrades it post-mount.`n      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading localStorage requires an effect`n      if (window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1") setCollapsed(true);
    } catch {
      // Storage can be unavailable (private mode); the default is fine.
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Non-critical preference.
      }
      return next;
    });
  }

  const searchItems = useMemo(() => flattenNav(nav), [nav]);

  return (
    <div
      data-slot="app-shell"
      className={cn("flex h-svh w-full overflow-hidden bg-background text-foreground", className)}
    >
      <a
        href="#app-shell-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-popover focus:px-3 focus:py-2 focus:text-sm focus:text-popover-foreground focus:shadow-md"
      >
        {t("skipToContent")}
      </a>
      <aside
        data-slot="app-shell-sidebar"
        className={cn(
          "hidden h-full shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 md:flex",
          collapsed ? "w-[4.5rem]" : "w-[17.5rem]",
        )}
      >
        <AppSidebar
          items={nav}
          collapsed={collapsed}
          onToggleCollapsed={toggleCollapsed}
          user={user}
          signOut={signOut}
          brandHref={brandHref}
          brandName={brandName}
          brandLogoSrc={brandLogoSrc}
          footerNote={footerNote}
        />
      </aside>

      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <AppHeader
          user={user}
          signOut={signOut}
          brandHref={brandHref}
          brandName={brandName}
          brandLogoSrc={brandLogoSrc}
          searchItems={searchItems}
          searchPlaceholder={searchPlaceholder}
          notifications={notifications}
          language={language}
          leading={leading}
          help={help}
          onOpenMenu={() => setMobileOpen(true)}
        />
        <main
          id="app-shell-main"
          tabIndex={-1}
          data-slot="app-shell-main"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-4 outline-none md:p-6"
        >
          {children}
        </main>
        <MobileTabBar items={nav} onOpenMore={() => setMobileOpen(true)} />
      </div>

      <MobileNavSheet
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        items={nav}
        user={user}
        signOut={signOut}
        brandHref={brandHref}
        brandName={brandName}
        brandLogoSrc={brandLogoSrc}
        footerNote={footerNote}
      />
    </div>
  );
}

export type { AppShellProps };
export { AppShell };
