"use client";

import { useLocale } from "next-intl";

import { formatNum } from "@/lib/format";

/**
 * Inline locale-aware number for JSX displays. bn -> Bengali numerals,
 * en -> Latin (client decision: digits follow the selected language).
 */
export function Num({ value }: { value: number }) {
  const locale = useLocale();
  return <>{formatNum(value, locale)}</>;
}
