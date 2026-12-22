/**
 * Tab identities for Stock → Agent Biri - shared by the SERVER page (which
 * parses `?tab=`) and the client tab bar. Deliberately NOT a "use client"
 * module: Next.js forbids calling client-file exports from server code.
 */
export type BiriTab = "balance" | "assign" | "ledger";

export const BIRI_TABS: BiriTab[] = ["balance", "assign", "ledger"];

/** Accepts the `?tab=` value; anything unknown falls back to the default. */
export function parseBiriTab(value: string | undefined): BiriTab {
  return (BIRI_TABS as readonly string[]).includes(value ?? "") ? (value as BiriTab) : "balance";
}
