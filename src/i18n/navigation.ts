import { createNavigation } from "next-intl/navigation";

import { routing } from "./routing";

/**
 * Locale-aware navigation primitives. Use these INSTEAD of `next/link` and
 * `next/navigation`'s `redirect`/`useRouter`/`usePathname` so every href,
 * redirect and active-state comparison keeps the current locale prefix.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
