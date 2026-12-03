import { describe, expect, it } from "vitest";

import { flattenNav, isGroupActive, isItemActive, tabBarEntries } from "./nav-utils";
import type { SidebarNavItem } from "./types";

const NAV: SidebarNavItem[] = [
  { href: "/admin/employees", label: "Employees" },
  { href: "/admin", label: "Home", exact: true },
  {
    label: "Company",
    children: [
      { href: "/admin/company/profile", label: "Company Profile" },
      { href: "/admin/company/branches", label: "Branches" },
    ],
  },
];

describe("isItemActive", () => {
  it("matches section prefixes but not sibling prefixes", () => {
    expect(isItemActive("/admin/employees/42", NAV[0] as SidebarNavItem)).toBe(true);
    expect(isItemActive("/admin/employees", NAV[0] as SidebarNavItem)).toBe(true);
    expect(isItemActive("/admin/employees-archive", NAV[0] as SidebarNavItem)).toBe(false);
    expect(isItemActive("/admin/payroll", NAV[0] as SidebarNavItem)).toBe(false);
  });

  it("honours the exact flag", () => {
    expect(isItemActive("/admin", NAV[1] as SidebarNavItem)).toBe(true);
    expect(isItemActive("/admin/employees", NAV[1] as SidebarNavItem)).toBe(false);
  });

  it("is false for href-less group headers", () => {
    expect(isItemActive("/admin/company/profile", NAV[2] as SidebarNavItem)).toBe(false);
  });
});

describe("isGroupActive", () => {
  it("is true when any child matches", () => {
    expect(isGroupActive("/admin/company/branches", NAV[2] as SidebarNavItem)).toBe(true);
    expect(isGroupActive("/admin/payroll", NAV[2] as SidebarNavItem)).toBe(false);
  });
});

describe("flattenNav", () => {
  it("flattens groups depth-first with a section label", () => {
    expect(flattenNav(NAV)).toEqual([
      { href: "/admin/employees", label: "Employees", icon: undefined },
      { href: "/admin", label: "Home", icon: undefined },
      {
        href: "/admin/company/profile",
        label: "Company Profile",
        icon: undefined,
        section: "Company",
      },
      { href: "/admin/company/branches", label: "Branches", icon: undefined, section: "Company" },
    ]);
  });

  it("skips href-less entries", () => {
    expect(flattenNav([{ label: "Orphan" }])).toEqual([]);
  });
});

describe("tabBarEntries", () => {
  const flat = (count: number): SidebarNavItem[] =>
    Array.from({ length: count }, (_unused, index) => ({
      href: `/p/${index}`,
      label: `Item ${index}`,
    }));

  it("shows all tabs when they fit", () => {
    expect(tabBarEntries(flat(6))).toEqual({ tabs: flat(6), hasMore: false });
  });

  it("overflows to five tabs plus More", () => {
    const { tabs, hasMore } = tabBarEntries(flat(7));
    expect(hasMore).toBe(true);
    expect(tabs).toHaveLength(5);
  });

  it("never shows groups as tabs", () => {
    const { tabs, hasMore } = tabBarEntries([{ label: "Company", children: flat(2) }, ...flat(3)]);
    expect(hasMore).toBe(true);
    expect(tabs).toHaveLength(3);
  });
});
