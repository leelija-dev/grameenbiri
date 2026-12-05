/**
 * Locale-aware number formatting + parsing (PLAN: digits follow the
 * selected language - bn shows ০-৯, en shows 0-9).
 *
 * Pure module: safe to import from server actions, services AND client
 * components (the React `Num` wrapper lives in components/num.tsx).
 */
const BN_DIGITS = "০১২৩৪৫৬৭৮৯";

/** Latin-grouped string, digits converted for bn. */
export function formatNum(value: number, locale: string): string {
  const latin = Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 });
  return locale === "bn" ? latin.replace(/\d/g, (d) => BN_DIGITS[Number(d)]) : latin;
}

/** Accepts Latin OR Bengali digits (staff may type either). */
export function parseNum(input: string): number {
  const normalized = input.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
  const trimmed = normalized.replace(/,/g, "").trim();
  // Number("") is 0, which would silently turn an empty field into a zero
  // quantity. Empty/junk must surface as NaN so callers can reject it.
  if (trimmed === "") return Number.NaN;
  return Number(trimmed);
}
