/**
 * Server-side pagination for the list views (PLAN: 25 rows per page).
 *
 * The page number lives in the URL (`?page=N`) so back/forward and shared
 * links keep their position; `Pagination` re-emits every other query param,
 * so filters on the page survive paging.
 */

/** Rows per page for every list table. */
export const PAGE_SIZE = 25;

/** 1-based page from `searchParams`, clamped to a sane positive integer.
 *
 * `key` lets a page carry two independent pagers (recipes + batch history)
 * without them fighting over the same query param. */
export function pageNum(
  searchParams: { page?: string | string[] } & Record<string, string | string[] | undefined>,
  key = "page",
): number {
  const raw = searchParams[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = Number.parseInt(value ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/** Prisma `skip` for a 1-based page. */
export function skipFor(page: number): number {
  return (page - 1) * PAGE_SIZE;
}
