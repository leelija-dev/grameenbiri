/**
 * Tab identities for the Packaging agents menu - shared by the SERVER page
 * (which parses `?tab=`) and the client tab bar. Deliberately NOT a
 * "use client" module: Next.js forbids calling client-file exports from
 * server code.
 *
 *   agents  (default)  the packaging-agent list + workload
 *   entries            the packaging register (was /packaging)
 */
export type PackagingAgentsTab = "agents" | "entries";

export const PACKAGING_AGENTS_TABS: PackagingAgentsTab[] = ["agents", "entries"];

/** Accepts the `?tab=` value; anything unknown falls back to the default. */
export function parsePackagingAgentsTab(value: string | undefined): PackagingAgentsTab {
  return (PACKAGING_AGENTS_TABS as readonly string[]).includes(value ?? "")
    ? (value as PackagingAgentsTab)
    : "agents";
}
