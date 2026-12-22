import type { LucideIcon } from "lucide-react";

import {
  BanknoteIcon,
  BarChart3Icon,
  BoxesIcon,
  HandshakeIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  SettingsIcon,
} from "@/icons";
import type { SidebarNavItem } from "@/components";

/**
 * Navigation for the signed-in app (PLAN M2/M10). Modules not yet built are
 * marked `soon` - they render dimmed with a badge rather than 404ing.
 *
 * Admin children (users/audit/settings) are permission-filtered at render
 * time in the app layout - a user without admin permissions never sees them.
 */
type NavItem = {
  href: string;
  labelKey: string;
  icon: LucideIcon;
  soon?: boolean;
  /** Permission required to SEE this item (not to open - pages re-check). */
  seePermission?: string;
  children?: { href: string; labelKey: string; seePermission?: string }[];
};

export const APP_NAV: NavItem[] = [
  { href: "/dashboard", labelKey: "navDashboard", icon: LayoutDashboardIcon },
  // Master Data (client request 2026-12-22): the reference-data screens
  // (items / warehouses / recipes) move out of Stock into their own group.
  // The group is intentionally ungated - children filter themselves, so a
  // user with only `recipe.read` still sees Master Data > Recipes.
  {
    href: "/stock",
    labelKey: "navMasterData",
    icon: LayoutGridIcon,
    children: [
      { href: "/stock/items", labelKey: "navItems", seePermission: "stock.read" },
      { href: "/stock/warehouses", labelKey: "navWarehouses", seePermission: "stock.read" },
      { href: "/stock/recipes", labelKey: "navRecipes", seePermission: "recipe.read" },
    ],
  },
  {
    href: "/stock",
    labelKey: "navStock",
    icon: BoxesIcon,
    seePermission: "stock.read",
    children: [
      // Stock split (2026-12-17): the generic Balances/Movements pages are
      // gone - each menu owns the movements that its own workflow causes.
      { href: "/stock/raw", labelKey: "navRaw", seePermission: "stock.read" },
      { href: "/stock/agent-biri", labelKey: "navAgentBiri", seePermission: "stock.read" },
      { href: "/stock/packaged", labelKey: "navPackaged", seePermission: "stock.read" },
    ],
  },
  // ONE Agents group (client request 2026-12-21): the field-agent module
  // (renamed "Product agents") and the packaging module share one sidebar
  // disclosure - each row still opens its own statement at /agents/[id] or
  // /packaging-agents/[id]. The parent href is inert: the group renders as a
  // toggle (expanded), a flyout (collapsed rail) and behind "More" on phones.
  {
    href: "/agents",
    labelKey: "navAgentsGroup",
    icon: HandshakeIcon,
    seePermission: "agent.read",
    children: [
      { href: "/agents", labelKey: "navAgents", seePermission: "agent.read" },
      // The old `/packaging` register is the "Daily entries" tab of this page.
      { href: "/packaging-agents", labelKey: "navPackagingAgents", seePermission: "packaging.read" },
    ],
  },
  { href: "/payments", labelKey: "navPayments", icon: BanknoteIcon, seePermission: "payment.read" },
  // Client request 2026-12-17: per-agent sheet report with PDF/Excel export.
  { href: "/agent-report", labelKey: "navAgentReport", icon: BarChart3Icon, seePermission: "report.read" },
  // Reports hidden temporarily (client request 2026-12-21); re-enable later.
  // { href: "/reports", labelKey: "navReports", icon: FileTextIcon, seePermission: "report.read" },
  {
    href: "/admin",
    labelKey: "navAdmin",
    icon: SettingsIcon,
    seePermission: "user.manage",
    children: [
      { href: "/admin/users", labelKey: "navUsers", seePermission: "user.manage" },
      { href: "/admin/audit", labelKey: "navAudit", seePermission: "audit.read" },
      { href: "/admin/settings", labelKey: "navSettings", seePermission: "settings.manage" },
      { href: "/admin/conversion", labelKey: "navConversion", seePermission: "settings.manage" },
    ],
  },
];

/** Build the SidebarNavItem[] for a locale, translating + permission-filtering. */
export function buildNav(
  t: (key: string) => string,
  can: (permission: string) => boolean,
): SidebarNavItem[] {
  return APP_NAV.filter((item) => !item.seePermission || can(item.seePermission)).map((item) => ({
    href: item.href,
    label: t(item.labelKey),
    icon: item.icon,
    soon: item.soon,
    ...(item.children
      ? {
          children: item.children
            .filter((c) => !c.seePermission || can(c.seePermission))
            .map((c) => ({ href: c.href, label: t(c.labelKey) })),
        }
      : {}),
  }));
}
