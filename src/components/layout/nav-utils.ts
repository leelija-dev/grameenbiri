import type { LucideIcon } from "lucide-react";

import type { SidebarNavItem } from "./types";

/** A flattened destination, used by the header jump-to search. */
type NavSearchItem = {
  href: string;
  label: string;
  icon?: LucideIcon;
  /** Label of the group the destination lives in, when nested. */
  section?: string;
};

function isItemActive(pathname: string, item: SidebarNavItem): boolean {
  const href = item.href;
  if (!href) return false;
  if (item.exact) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function isGroupActive(pathname: string, item: SidebarNavItem): boolean {
  return (item.children ?? []).some((child) => isItemActive(pathname, child));
}

/** Every navigable destination in the nav tree, depth-first, for search. */
function flattenNav(items: SidebarNavItem[]): NavSearchItem[] {
  const out: NavSearchItem[] = [];

  for (const item of items) {
    if (item.children?.length) {
      for (const child of item.children) {
        if (child.href) {
          out.push({ href: child.href, label: child.label, icon: child.icon, section: item.label });
        }
      }
    } else if (item.href) {
      out.push({ href: item.href, label: item.label, icon: item.icon });
    }
  }

  return out;
}

/** Bottom tab bar slots before the overflow "More" tab takes over. */
const MAX_TABS = 6;
const MAX_TABS_WITH_MORE = 5;

type TabBarEntries = {
  tabs: SidebarNavItem[];
  hasMore: boolean;
};

/**
 * Top-level destinations for the mobile tab bar. Groups are never tabs —
 * they live behind "More", which opens the full navigation drawer.
 */
function tabBarEntries(items: SidebarNavItem[]): TabBarEntries {
  const flat = items.filter((item) => !item.children?.length && item.href);
  const hasGroups = items.some((item) => item.children?.length);

  if (!hasGroups && flat.length <= MAX_TABS) {
    return { tabs: flat, hasMore: false };
  }
  return { tabs: flat.slice(0, MAX_TABS_WITH_MORE), hasMore: true };
}

export type { NavSearchItem, TabBarEntries };
export { flattenNav, isGroupActive, isItemActive, tabBarEntries };
