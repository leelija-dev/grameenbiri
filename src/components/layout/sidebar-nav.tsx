"use client";

import { cn } from "cn";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { isGroupActive, isItemActive } from "./nav-utils";
import type { SidebarNavItem } from "./types";

type SidebarNavProps = {
  items: SidebarNavItem[];
  /** Icon-rail mode: labels become tooltips, groups become flyout menus. */
  collapsed?: boolean;
  /** Distinguishes the nav landmark when several navigation regions are on screen. */
  label?: string;
  onNavigate?: () => void;
  className?: string;
};

const LINK_CLASSES =
  "flex items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function linkTone(active: boolean): string {
  // Solid brand pill rather than the old bg-primary/15 + text-primary-emphasis
  // tint. White on --color-primary measures ~6:1 (oklch L .546 -> Y ~.125),
  // comfortably above WCAG AA at 14px - the tokens.css warning about `primary`
  // failing AA is about blue TEXT on a pale pill, a different pairing.
  // One function covers the expanded sidebar, the collapsed icon rail, the
  // CollapsedGroup flyout trigger and the mobile drawer (all reuse it).
  return active
    ? "bg-primary text-primary-foreground"
    : "text-muted-foreground hover:bg-muted hover:text-foreground";
}

function SidebarNavLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: SidebarNavItem;
  active: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const inner = (
    <>
      {Icon ? <Icon className="size-5 shrink-0" aria-hidden="true" /> : null}
      <span className={cn("min-w-0 flex-1 truncate text-left", collapsed && "sr-only")}>
        {item.label}
      </span>
      {!collapsed && item.badge ? item.badge : null}
    </>
  );

  const link = (
    <Link
      href={item.href ?? "#"}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={cn(
        LINK_CLASSES,
        linkTone(active),
        collapsed ? "h-10 w-10 justify-center px-0" : "h-10",
      )}
    >
      {inner}
    </Link>
  );

  if (!collapsed) return link;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            href={item.href ?? "#"}
            aria-current={active ? "page" : undefined}
            onClick={onNavigate}
            className={cn(LINK_CLASSES, linkTone(active), "h-10 w-10 justify-center px-0")}
          />
        }
      >
        {inner}
      </TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}

/** Collapsed rail: the group opens as a flyout menu next to the icon. */
function CollapsedGroup({
  item,
  pathname,
  onNavigate,
}: {
  item: SidebarNavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const active = isGroupActive(pathname, item);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="lg"
            className={cn("h-10 w-10 rounded-lg", linkTone(active))}
            aria-label={item.label}
          />
        }
      >
        {Icon ? <Icon className="size-5 shrink-0" aria-hidden="true" /> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{item.label}</DropdownMenuLabel>
        </DropdownMenuGroup>
        {(item.children ?? []).map((child) => {
          const ChildIcon = child.icon;
          const childActive = isItemActive(pathname, child);
          return (
            <DropdownMenuItem
              key={child.href ?? child.label}
              render={
                <Link
                  href={child.href ?? "#"}
                  onClick={onNavigate}
                  aria-current={childActive ? "page" : undefined}
                />
              }
            >
              {ChildIcon ? <ChildIcon className="size-4 shrink-0" aria-hidden="true" /> : null}
              <span className="min-w-0 flex-1 truncate">{child.label}</span>
              {childActive ? <CheckIcon className="size-4 shrink-0 text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Expanded sidebar: a toggle that reveals the nested destinations. */
function ExpandedGroup({
  item,
  pathname,
  onNavigate,
}: {
  item: SidebarNavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const active = isGroupActive(pathname, item);
  const [open, setOpen] = useState(active);

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className={cn(LINK_CLASSES, "h-10 w-full", linkTone(active))}
      >
        {Icon ? <Icon className="size-5 shrink-0" aria-hidden="true" /> : null}
        <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
        <ChevronDownIcon
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="flex flex-col gap-1 ps-5">
          {(item.children ?? []).map((child) => (
            <SidebarNavLink
              key={child.href ?? child.label}
              item={child}
              active={isItemActive(pathname, child)}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SidebarNav({ items, collapsed = false, label, onNavigate, className }: SidebarNavProps) {
  const pathname = usePathname();
  const t = useTranslations("Chrome");

  return (
    <TooltipProvider>
      <nav
        data-slot="sidebar-nav"
        aria-label={label ?? "Main navigation"}
        className={cn("flex flex-col gap-1 p-2", className)}
      >
        {items.map((item) => {
          // Static group heading (template's "Overview", "Tenants", ...).
          if (item.section) {
            if (collapsed) return null;
            return (
              <p
                key={item.label}
                className="px-3 pt-4 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                {item.label}
              </p>
            );
          }

          // Destination without a page yet: visible, dimmed, inert.
          if (item.soon) {
            const SoonIcon = item.icon;
            return (
              <div
                key={item.label}
                aria-disabled="true"
                className={cn(
                  LINK_CLASSES,
                  "h-10 cursor-not-allowed text-muted-foreground opacity-60",
                  collapsed && "w-10 justify-center px-0",
                )}
                title={`${item.label} - ${t("soon")}`}
              >
                {SoonIcon ? <SoonIcon className="size-5 shrink-0" aria-hidden="true" /> : null}
                <span className={cn("min-w-0 flex-1 truncate text-left", collapsed && "sr-only")}>
                  {item.label}
                </span>
                {collapsed ? null : <Badge variant="secondary">{t("soon")}</Badge>}
              </div>
            );
          }

          if (item.children?.length) {
            return collapsed ? (
              <CollapsedGroup
                key={item.label}
                item={item}
                pathname={pathname}
                onNavigate={onNavigate}
              />
            ) : (
              <ExpandedGroup
                key={item.label}
                item={item}
                pathname={pathname}
                onNavigate={onNavigate}
              />
            );
          }

          return (
            <SidebarNavLink
              key={item.href ?? item.label}
              item={item}
              active={isItemActive(pathname, item)}
              collapsed={collapsed}
              onNavigate={onNavigate}
            />
          );
        })}
      </nav>
    </TooltipProvider>
  );
}

export type { SidebarNavProps };
export { SidebarNav };
