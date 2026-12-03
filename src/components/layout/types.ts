import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A sidebar / drawer / tab-bar destination.
 *
 * When `children` is present the item renders as a collapsible group: the
 * header is a toggle, not a link (`href` is ignored), and each child is a
 * destination. `icon` must be a client reference (import from `@/components`)
 * whenever the item is built in a Server Component.
 */
type SidebarNavItem = {
  href?: string;
  label: string;
  icon?: LucideIcon;
  badge?: ReactNode;
  exact?: boolean;
  children?: SidebarNavItem[];
  /**
   * Static group heading (template style: "Overview", "Tenants", ...).
   * `label` is the heading; `href`/`children`/`icon` are ignored. Rendered as
   * a non-interactive section header and hidden in the collapsed rail.
   */
  section?: boolean;
  /**
   * A destination that exists in the information architecture but has no page
   * yet: rendered dimmed, non-interactive, with a "Soon" badge (Chrome.soon).
   */
  soon?: boolean;
};

/** Display-only identity shown in the shell chrome. */
type AppUser = {
  name: string;
  roleLabel: string;
};

/** App-agnostic notification row for the header bell. */
type AppNotification = {
  id: string;
  title: string;
  body?: string | null;
  createdAt: string;
  read: boolean;
};

/**
 * A Server Action wired into shell forms and menu items. Accepts FormData so
 * both `<form action={...}>` (progressive enhancement) and direct invocation
 * (`action(new FormData())`) work with the same type.
 */
type FormAction = (formData: FormData) => void | Promise<void>;

export type { AppNotification, AppUser, FormAction, SidebarNavItem };
