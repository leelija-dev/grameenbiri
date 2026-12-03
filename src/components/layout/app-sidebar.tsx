"use client";

import { cn } from "cn";
import { ChevronsLeftIcon, ChevronsRightIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { NavBrand } from "./nav-brand";
import { SidebarNav } from "./sidebar-nav";
import type { AppUser, FormAction, SidebarNavItem } from "./types";
import { UserCard } from "./user-card";

type AppSidebarProps = {
  items: SidebarNavItem[];
  collapsed: boolean;
  onToggleCollapsed: () => void;
  user: AppUser;
  signOut: FormAction;
  brandHref: string;
  brandName?: string;
  brandLogoSrc?: string | null;
  /** Attribution line above the user card; hidden on the collapsed rail. */
  footerNote?: ReactNode;
  onNavigate?: () => void;
};

function AppSidebar({
  items,
  collapsed,
  onToggleCollapsed,
  user,
  signOut,
  brandHref,
  brandName,
  brandLogoSrc,
  footerNote,
  onNavigate,
}: AppSidebarProps) {
  const t = useTranslations("Chrome");
  return (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          "flex h-16 shrink-0 items-center border-b border-border",
          collapsed ? "justify-center px-2" : "gap-2 px-4",
        )}
      >
        <NavBrand
          href={brandHref}
          name={brandName}
          logoSrc={brandLogoSrc}
          compact={collapsed}
          onNavigate={onNavigate}
        />
        {!collapsed ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="ms-auto"
            onClick={onToggleCollapsed}
            aria-label={t("collapseSidebar")}
          >
            <ChevronsLeftIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {collapsed ? (
        <div className="flex shrink-0 justify-center py-2">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggleCollapsed}
            aria-label={t("expandSidebar")}
          >
            <ChevronsRightIcon aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <SidebarNav items={items} collapsed={collapsed} onNavigate={onNavigate} />
      </div>

      <div className="shrink-0 border-t border-border">
        {footerNote && !collapsed ? (
          <p className="px-4 pt-2 text-center text-xs text-muted-foreground">{footerNote}</p>
        ) : null}
        <UserCard user={user} signOut={signOut} collapsed={collapsed} />
      </div>
    </div>
  );
}

export type { AppSidebarProps };
export { AppSidebar };
