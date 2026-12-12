// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoxesIcon, UsersIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "./app-shell";
import type { SidebarNavItem } from "./types";

vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/registers",
  useRouter: () => ({ push: vi.fn() }),
}));

// jsdom has no ResizeObserver; the popover positioning layer expects one.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

// The shell persists the collapsed state per device — each test starts expanded.
beforeEach(() => {
  window.localStorage.clear();
});

const NAV: SidebarNavItem[] = [
  { href: "/registers", label: "Registers", icon: UsersIcon },
  {
    label: "Stock",
    icon: BoxesIcon,
    children: [
      { href: "/stock/items", label: "Items", icon: BoxesIcon },
      { href: "/stock/warehouses", label: "Warehouses", icon: BoxesIcon },
    ],
  },
];

const USER = { name: "Sk Mujahid Kabir", roleLabel: "Admin" };

const NOTIFICATIONS = {
  unreadCount: 1,
  items: [
    {
      id: "n1",
      title: "Stock balances report ready",
      body: "Your stock balances report is ready to download.",
      createdAt: "2026-10-01T09:00:00.000Z",
      read: false,
    },
  ],
  viewAllHref: "/reports",
  onMarkAllRead: async () => {},
};

function Shell({ children }: { children?: ReactNode }) {
  return (
    <AppShell
      nav={NAV}
      user={USER}
      signOut={async () => {}}
      brandHref="/admin"
      notifications={NOTIFICATIONS}
    >
      {children}
    </AppShell>
  );
}

describe("AppShell", () => {
  it("renders brand, destinations, search, user and children", () => {
    render(<Shell>Page content</Shell>);
    const sidebar = screen.getByRole("complementary");

    expect(within(sidebar).getByText("Grameen Biri")).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: "Registers" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: /stock/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/search units/i)).toBeInTheDocument();
    // Name + role appear in the sidebar footer and the header user menu.
    expect(screen.getAllByText(USER.name).length).toBeGreaterThan(0);
    expect(screen.getAllByText(USER.roleLabel).length).toBeGreaterThan(0);
    expect(screen.getByText("Page content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /notifications/i })).toBeInTheDocument();
    // Groups push the bottom tab bar into the "More" overflow.
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    // Keyboard users can jump straight past the chrome.
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute(
      "href",
      "#app-shell-main",
    );
  });

  it("opens the search palette with the keyboard shortcut", async () => {
    render(<Shell />);
    const input = screen.getByRole("combobox", { name: "Search navigation" });

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    expect(input).toHaveFocus();
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /registers/i })).toBeInTheDocument();
  });

  it("reveals nested destinations when a group is expanded", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    const sidebar = screen.getByRole("complementary");

    expect(within(sidebar).queryByText("Items")).not.toBeInTheDocument();

    await user.click(within(sidebar).getByRole("button", { name: /stock/i }));

    expect(within(sidebar).getByRole("link", { name: "Items" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: "Warehouses" })).toBeInTheDocument();
  });

  it("collapses to the icon rail and back", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    const sidebar = screen.getByRole("complementary");

    await user.click(within(sidebar).getByRole("button", { name: "Collapse sidebar" }));

    // Compact mode drops the wordmark and exposes the expand control.
    expect(within(sidebar).queryByText("Grameen Biri")).not.toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: "Registers" })).toBeInTheDocument();
  });

  it("opens the group flyout from the icon rail", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    const sidebar = screen.getByRole("complementary");

    await user.click(within(sidebar).getByRole("button", { name: "Collapse sidebar" }));
    await user.click(within(sidebar).getByRole("button", { name: /stock/i }));

    expect(await screen.findByRole("menuitem", { name: /items/i })).toBeInTheDocument();
  });

  it("opens the header account menu", async () => {
    const user = userEvent.setup();
    render(<Shell />);

    await user.click(screen.getByRole("button", { name: /sk mujahid kabir/i }));

    expect(await screen.findByRole("menuitem", { name: /sign out/i })).toBeInTheDocument();
  });

  it("opens the account menu from the icon rail", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    const sidebar = screen.getByRole("complementary");

    await user.click(within(sidebar).getByRole("button", { name: "Collapse sidebar" }));
    await user.click(within(sidebar).getByRole("button", { name: /account menu/i }));

    expect(await screen.findByRole("menuitem", { name: /sign out/i })).toBeInTheDocument();
  });

  it("opens the notification panel with the unread item", async () => {
    const user = userEvent.setup();
    render(<Shell />);

    await user.click(screen.getByRole("button", { name: /notifications/i }));

    expect(await screen.findByText("Stock balances report ready")).toBeInTheDocument();
    expect(screen.getByText("Mark all read")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute(
      "href",
      "/reports",
    );
  });

  it("opens the mobile drawer from the hamburger button", async () => {
    const user = userEvent.setup();
    render(<Shell />);

    await user.click(screen.getByRole("button", { name: "Open navigation" }));

    expect(await screen.findByText("Navigation")).toBeInTheDocument();
  });
});
