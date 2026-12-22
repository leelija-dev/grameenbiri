/**
 * Tab identities for Stock → Packaged Product - shared by the SERVER page
 * (which parses `?tab=`) and the client tab bar. Deliberately NOT a
 * "use client" module: Next.js forbids calling client-file exports from
 * server code.
 *
 * `receipt` (the batch-receipt form) was dropped 2026-12-21: an unknown
 * `?tab=` value falls back to the default, so old links land on Balance.
 */
export type PackagedTab = "balance" | "ledger";

export const PACKAGED_TABS: PackagedTab[] = ["balance", "ledger"];

/** Accepts the `?tab=` value; anything unknown falls back to the default. */
export function parsePackagedTab(value: string | undefined): PackagedTab {
  return (PACKAGED_TABS as readonly string[]).includes(value ?? "")
    ? (value as PackagedTab)
    : "balance";
}
