import { redirect } from "next/navigation";

export const metadata = { robots: { index: false, follow: false } };

/**
 * `/packaging` is GONE as a destination (client request 2026-12-21): the
 * register moved to the Packaging agents menu's `?tab=entries` panel, and
 * the sidebar has a single "Packaging agents" entry (the Agents → statement
 * shape). This route stays only so old bookmarks, the payment-history link
 * and saved `returnTo` values land somewhere sensible - every query param is
 * carried over, with `tab=entries` forced.
 */
export default async function PackagingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const p = new URLSearchParams({ tab: "entries" });
  for (const [k, v] of Object.entries(sp)) {
    if (k === "tab") continue;
    if (Array.isArray(v)) for (const one of v) p.append(k, one);
    else if (v !== undefined) p.set(k, v);
  }
  redirect(`/packaging-agents?${p.toString()}`);
}
