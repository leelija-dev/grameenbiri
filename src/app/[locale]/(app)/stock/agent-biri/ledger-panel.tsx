import { getTranslations } from "next-intl/server";

import { FilterBar, type FilterField } from "@/components/stock/filter-bar";
import { MovementHistory } from "@/components/stock/movement-history";
import type { listMovements } from "@/server/stock/movements";

type MovementRow = Awaited<ReturnType<typeof listMovements>>[number];
type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type WhOpt = { id: string; code: string };

/**
 * Ledger tab: every movement this menu causes (`biri_received` IN and
 * `to_packaging` OUT) behind the Raw Material ledger's filter bar - item,
 * warehouse, type, range, free text.
 */
export async function LedgerPanel({
  items,
  warehouses,
  movements,
  total,
  page,
  params,
  filters,
  clearHref,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  movements: MovementRow[];
  total: number;
  page: number;
  params: Record<string, string | string[] | undefined>;
  filters: { fitem: string; fwh: string; fkind: string; ffrom: string; fto: string; q: string };
  clearHref: string;
}) {
  const t = await getTranslations("Stock");

  const fields: FilterField[] = [
    {
      type: "select",
      name: "fitem",
      label: t("colItem"),
      value: filters.fitem,
      options: items.map((i) => ({ value: i.id, label: `${i.code} — ${i.nameEn}` })),
    },
    {
      type: "select",
      name: "fwh",
      label: t("colWarehouse"),
      value: filters.fwh,
      options: warehouses.map((w) => ({ value: w.id, label: w.code })),
    },
    {
      type: "select",
      name: "fkind",
      label: t("colType"),
      value: filters.fkind,
      options: [
        { value: "biri_received", label: t("kindBiriReceived") },
        { value: "to_packaging", label: t("kindToPackaging") },
      ],
    },
    { type: "date", name: "ffrom", label: t("filterFrom"), value: filters.ffrom },
    { type: "date", name: "fto", label: t("filterTo"), value: filters.fto },
    {
      type: "text",
      name: "q",
      label: t("filterSearch"),
      value: filters.q,
      placeholder: t("searchPlaceholder"),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("ledgerTitle")}</h2>
      <FilterBar
        tab="ledger"
        fields={fields}
        clearHref={clearHref}
        labels={{ all: t("filterAll"), apply: t("filterApply"), clear: t("filterClear") }}
      />
      <MovementHistory
        rows={movements}
        total={total}
        page={page}
        params={params}
        pageKey="page"
        kindLabels={{
          biri_received: t("kindBiriReceived"),
          to_packaging: t("kindToPackaging"),
        }}
        labels={{
          when: t("colWhen"),
          type: t("colType"),
          item: t("colItem"),
          warehouse: t("colWarehouse"),
          qty: t("colQty"),
          note: t("colNote"),
          by: t("colBy"),
          empty: t("noMovements"),
        }}
      />
    </section>
  );
}
