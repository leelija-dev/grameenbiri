import type { LucideIcon } from "lucide-react";

import {
  BanknoteIcon,
  BoxesIcon,
  ClipboardListIcon,
  FileTextIcon,
  HandshakeIcon,
  LayoutDashboardIcon,
  PackageIcon,
  SettingsIcon,
} from "@/icons";
import type { SidebarNavItem } from "@/components";

/**
 * Navigation for the signed-in app (PLAN M2). Modules beyond dashboard are
 * marked `soon` until their phase lands - they render dimmed with a badge
 * rather than 404ing.
 *
 * Order matters: it is the sidebar order. Labels come from Chrome messages
 * via the app layout (this file stays data-only).
 */
export const APP_NAV: { href: string; labelKey: string; icon: LucideIcon; soon?: boolean }[] = [
  { href: "/dashboard", labelKey: "navDashboard", icon: LayoutDashboardIcon },
  { href: "/registers", labelKey: "navRegisters", icon: ClipboardListIcon, soon: true },
  { href: "/stock", labelKey: "navStock", icon: BoxesIcon, soon: true },
  { href: "/agents", labelKey: "navAgents", icon: HandshakeIcon, soon: true },
  { href: "/packaging", labelKey: "navPackaging", icon: PackageIcon, soon: true },
  { href: "/payments", labelKey: "navPayments", icon: BanknoteIcon, soon: true },
  { href: "/reports", labelKey: "navReports", icon: FileTextIcon, soon: true },
  { href: "/admin", labelKey: "navAdmin", icon: SettingsIcon, soon: true },
];

/** Build the SidebarNavItem[] for a locale, translating labels here. */
export function buildNav(t: (key: string) => string): SidebarNavItem[] {
  return APP_NAV.map((item) => ({
    href: item.href,
    label: t(item.labelKey),
    icon: item.icon,
    soon: item.soon,
  }));
}
