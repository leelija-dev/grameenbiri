/**
 * Tab identities for Stock → Raw Material - shared by the SERVER page (which
 * parses `?tab=`) and the client tab bar. Deliberately NOT a "use client"
 * module: Next.js forbids calling client-file exports from server code.
 */
export type RawTab = "balance" | "adjustment" | "purchase" | "blend" | "ledger";

export const RAW_TABS: RawTab[] = ["balance", "adjustment", "purchase", "blend", "ledger"];

/** Accepts the `?tab=` value; anything unknown falls back to the default. */
export function parseRawTab(value: string | undefined): RawTab {
  return (RAW_TABS as readonly string[]).includes(value ?? "") ? (value as RawTab) : "balance";
}
