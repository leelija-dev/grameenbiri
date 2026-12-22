import { redirect } from "next/navigation";

export const metadata = { robots: { index: false, follow: false } };

/**
 * `/packaging` is GONE as a destination (client request 2026-12-21): the
 * register moved into the Packaging agents menu, and is agent-wise as of
 * 2026-12-22 (it renders on each agent's statement, so there is no global
 * register URL left to force). The sidebar has a single "Packaging agents"
 * entry (the Agents → statement shape). This route stays only so old
 * bookmarks, the payment-history link and saved `returnTo` values land
 * somewhere sensible - every query param except `tab` is carried over.
 */
export default async function PackagingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === "tab") continue;
    if (Array.isArray(v)) for (const one of v) p.append(k, one);
    else if (v !== undefined) p.set(k, v);
  }
  const qs = p.toString();
  redirect(`/packaging-agents${qs ? `?${qs}` : ""}`);
}
