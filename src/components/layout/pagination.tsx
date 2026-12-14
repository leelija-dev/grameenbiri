"use client";

import { useTranslations } from "next-intl";

import { Link, usePathname } from "@/i18n/navigation";

type SearchParams = Record<string, string | string[] | undefined>;

type PaginationProps = {
  /** 1-based current page. */
  page: number;
  /** Total rows across all pages. */
  total: number;
  pageSize: number;
  /** The page's full search params - every key except the page key is preserved. */
  params: SearchParams;
  /**
   * Query key carrying the page number. Defaults to `page`; a page with two
   * independent lists (recipes + batch history) gives the second one its own
   * key so the two pagers do not fight over one param.
   */
  param?: string;
};

/** Rebuilds the query string with the page key swapped out, so filters survive.
 *
 * Returns only `?...`; the caller prepends `usePathname()` so the link is an
 * absolute path (a bare `?page=2` href relies on the router resolving it
 * against the current path, which is one fewer assumption to make). */
function searchFor(params: SearchParams, page: number, param: string): string {
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === param) continue;
    if (Array.isArray(value)) value.forEach((v) => next.append(key, v));
    else if (value !== undefined) next.set(key, value);
  }
  next.set(param, String(page));
  return `?${next.toString()}`;
}

/**
 * Server-side pager for the list tables (PLAN: 25 rows per page).
 *
 * Renders nothing when everything fits on one page, so small catalogs
 * (warehouses, books, agents) never show a pointless pager - which is why
 * every list can adopt this without worrying about its size.
 *
 * The URL carries the page, so back/forward and shared links keep their
 * position, and any filter params on the page are carried along.
 */
function Pagination({ page, total, pageSize, params, param = "page" }: PaginationProps) {
  const t = useTranslations("Chrome");
  const pathname = usePathname();

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const current = Math.min(Math.max(page, 1), totalPages);
  const hrefFor = (p: number) => `${pathname}${searchFor(params, p, param)}`;

  const edge = "rounded-md border border-border px-3 py-1.5 text-sm";
  const control = `${edge} transition-colors hover:border-primary hover:text-primary`;

  return (
    <nav
      aria-label={t("paginationLabel")}
      className="flex flex-wrap items-center justify-between gap-3 pt-1"
    >
      {current <= 1 ? (
        <span aria-disabled className={`${edge} text-muted-foreground opacity-50`}>
          {t("prevPage")}
        </span>
      ) : (
        <Link href={hrefFor(current - 1)} className={control}>
          {t("prevPage")}
        </Link>
      )}

      <span className="text-sm text-muted-foreground">
        {t("pageOf", { current, total: totalPages })}
      </span>

      {current >= totalPages ? (
        <span aria-disabled className={`${edge} text-muted-foreground opacity-50`}>
          {t("nextPage")}
        </span>
      ) : (
        <Link href={hrefFor(current + 1)} className={control}>
          {t("nextPage")}
        </Link>
      )}
    </nav>
  );
}

export type { PaginationProps };
export { Pagination };
