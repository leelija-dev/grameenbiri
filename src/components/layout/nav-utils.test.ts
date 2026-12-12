import { describe, expect, it } from "vitest";

import { flattenNav, isGroupActive, isItemActive, tabBarEntries } from "./nav-utils";
import type { SidebarNavItem } from "./types";

const NAV: SidebarNavItem[] = [
  { href: "/registers", label: "Registers" },
  { href: "/dashboard", label: "Home", exact: true },
  {
    label: "Stock",
    children: [
      { href: "/stock/items", label: "Items" },
      { href: "/stock/warehouses", label: "Warehouses" },
    ],
  },
];

describe("isItemActive", () => {
  it("matches section prefixes but not sibling prefixes", () => {
    expect(isItemActive("/registers/abc/def", NAV[0] as SidebarNavItem)).toBe(true);
    expect(isItemActive("/registers", NAV[0] as SidebarNavItem)).toBe(true);
    expect(isItemActive("/registers-archive", NAV[0] as SidebarNavItem)).toBe(false);
    expect(isItemActive("/stock", NAV[0] as SidebarNavItem)).toBe(false);
  });

  it("honours the exact flag", () => {
    expect(isItemActive("/dashboard", NAV[1] as SidebarNavItem)).toBe(true);
    expect(isItemActive("/registers", NAV[1] as SidebarNavItem)).toBe(false);
  });

  it("is false for href-less group headers", () => {
    expect(isItemActive("/stock/items", NAV[2] as SidebarNavItem)).toBe(false);
  });
});

describe("isGroupActive", () => {
  it("is true when any child matches", () => {
    expect(isGroupActive("/stock/warehouses", NAV[2] as SidebarNavItem)).toBe(true);
    expect(isGroupActive("/registers", NAV[2] as SidebarNavItem)).toBe(false);
  });
});

describe("flattenNav", () => {
  it("flattens groups depth-first with a section label", () => {
    expect(flattenNav(NAV)).toEqual([
      { href: "/registers", label: "Registers", icon: undefined },
      { href: "/dashboard", label: "Home", icon: undefined },
      {
        href: "/stock/items",
        label: "Items",
        icon: undefined,
        section: "Stock",
      },
      { href: "/stock/warehouses", label: "Warehouses", icon: undefined, section: "Stock" },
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
    const { tabs, hasMore } = tabBarEntries([{ label: "Stock", children: flat(2) }, ...flat(3)]);
    expect(hasMore).toBe(true);
    expect(tabs).toHaveLength(3);
  });
});
