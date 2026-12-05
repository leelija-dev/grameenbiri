"use client";

import { Button, Input } from "@/components";
import { useLocale, useTranslations } from "next-intl";
import { formatNum } from "@/lib/format";

import { recordReturnAction } from "../actions";

/** Inline material-return form for one dispatch item (partial returns OK). */
export function ReturnForm({
  dispatchId,
  agentId,
  stockItemId,
  max,
  uomCode,
  label,
  qtyLabel,
}: {
  dispatchId: string;
  agentId: string;
  stockItemId: string;
  max: number;
  uomCode: string;
  label: string;
  qtyLabel: string;
}) {
  const t = useTranslations("Agents");
  const locale = useLocale();
  return (
    <form action={recordReturnAction} className="flex items-center gap-2">
      <input type="hidden" name="dispatchId" value={dispatchId} />
      <input type="hidden" name="agentId" value={agentId} />
      <input type="hidden" name="stockItemId" value={stockItemId} />
      <label className="sr-only" htmlFor={`rt-${dispatchId}-${stockItemId}`}>
        {qtyLabel}
      </label>
      <Input
        id={`rt-${dispatchId}-${stockItemId}`}
        name="qty"
        type="text" inputMode="decimal"
        min={0}
        max={max}
        step="any"
        required
        placeholder={`≤ ${formatNum(max, locale)} ${uomCode}`}
        className="h-9 w-40 text-right font-mono"
      />
      <Button size="sm" variant="outline" type="submit">
        {label}
      </Button>
      <span className="text-xs text-muted-foreground">{t("colRemaining")}</span>
    </form>
  );
}
