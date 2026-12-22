import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { Button, Input, Label } from "@/components";
import { Link } from "@/i18n/navigation";
import { KIND_LABEL, MovementLedger } from "@/components/stock/movement-ledger";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string; kind: string };
type WhOpt = { id: string; code: string };
type MovementRow = Parameters<typeof MovementLedger>[0]["movements"][number];

export type LedgerFilters = {
  fitem: string;
  fwh: string;
  fkind: string;
  ffrom: string;
  fto: string;
  q: string;
};

/** The kinds this menu posts - the Ledger tab's scope (the stock split). */
export const LEDGER_KINDS = [
  "purchase",
  "purchase_return",
  "mix_in",
  "mix_out",
  "opening",
  "return",
  "adjustment",
] as const;

/**
 * Ledger tab: the whole movement history of this menu behind a filter bar
 * (item / warehouse / kind / date range). Filters live in the URL, so a
 * filtered view is shareable and survives paging.
 */
export async function LedgerPanel({
  items,
  warehouses,
  filters,
  movements,
  footer,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  filters: LedgerFilters;
  movements: MovementRow[];
  footer: ReactNode;
}) {
  const t = await getTranslations("Stock");
  const selectCls = "h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm";

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("ledgerTitle")}</h2>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
        <input type="hidden" name="tab" value="ledger" />

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ld-item">{t("colItem")}</Label>
          <select id="ld-item" name="fitem" defaultValue={filters.fitem} className={selectCls}>
            <option value="">{t("filterAll")}</option>
            {items.map((it) => (
              <option key={it.id} value={it.id}>
                {it.code} — {it.nameEn}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ld-wh">{t("colWarehouse")}</Label>
          <select id="ld-wh" name="fwh" defaultValue={filters.fwh} className={selectCls}>
            <option value="">{t("filterAll")}</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ld-kind">{t("colType")}</Label>
          <select id="ld-kind" name="fkind" defaultValue={filters.fkind} className={selectCls}>
            <option value="">{t("filterAll")}</option>
            {LEDGER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t((KIND_LABEL[k] ?? "kindOpening") as "kindOpening")}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ld-from">{t("filterFrom")}</Label>
          <Input id="ld-from" name="ffrom" type="date" defaultValue={filters.ffrom} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ld-to">{t("filterTo")}</Label>
          <Input id="ld-to" name="fto" type="date" defaultValue={filters.fto} />
        </div>

        <div className="flex min-w-52 flex-col gap-1.5">
          <Label htmlFor="ld-q">{t("filterSearch")}</Label>
          <Input
            id="ld-q"
            name="q"
            defaultValue={filters.q}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
          />
        </div>

        <div className="flex items-center gap-2">
          <Button type="submit">{t("filterApply")}</Button>
          <Link
            href="/stock/raw?tab=ledger"
            className="rounded-md border border-border px-3 py-2 text-sm font-medium hover:border-primary/50"
          >
            {t("filterClear")}
          </Link>
        </div>
      </form>

      <MovementLedger movements={movements} footer={footer} />
    </section>
  );
}
