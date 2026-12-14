import { Badge, buttonVariants, MobileCard, Pagination } from "@/components";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { requirePagePermission } from "@/lib/permissions";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import { countActiveItems } from "@/server/stock/items";
import { listBalances } from "@/server/stock/movements";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock balances (PLAN M3): item × warehouse matrix, low-stock rows
 * highlighted against the item's reorder level.
 *
 * The matrix needs at least one active warehouse to have rows at all, so the
 * empty state distinguishes "no items" from "no warehouse" instead of always
 * claiming there are no items.
 */
export default async function StockBalancesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const page = pageNum(sp);

  // listBalances builds the matrix in a stable order (items by code, then
  // warehouses by code), so paging is a plain slice of it - no extra query.
  const allRows = await listBalances();
  const rows = allRows.slice(skipFor(page), skipFor(page) + PAGE_SIZE);
  // The matrix is item x warehouse, so an empty table means either "no items"
  // or "no warehouse to join against" - the two need different messages.
  // Only worth the extra query when the table is actually empty.
  const activeItems = allRows.length === 0 ? await countActiveItems() : 0;

  const kindLabel = (kind: string) =>
    kind === "raw"
      ? t("kindRaw")
      : kind === "brand"
        ? t("kindBrand")
        : kind === "blend"
          ? t("kindBlend")
          : kind === "finished"
            ? t("kindFinished")
            : t("kindPackaging");

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("stockTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("stockSubtitle")}</p>
      </div>

      {allRows.length === 0 ? (
        activeItems === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noBalances")}</p>
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-5">
            <p className="text-sm text-muted-foreground">{t("noWarehouse")}</p>
            <Link href="/stock/warehouses" className={buttonVariants()}>
              {t("noWarehouseAction")}
            </Link>
          </div>
        )
      ) : (
        <>
        <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">{t("colItem")}</th>
                <th className="px-4 py-3">{t("colWarehouse")}</th>
                <th className="px-4 py-3">{t("colQuantity")}</th>
                <th className="px-4 py-3">{t("colKind")}</th>
                <th className="px-4 py-3">{t("colReorder")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const low = r.reorderLevel !== null && r.quantity <= r.reorderLevel;
                return (
                  <tr key={`${r.stockItemId}>${r.warehouseId}`} className="border-b border-border/50 last:border-0">
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-xs text-muted-foreground">{r.itemCode}</span>{" "}
                      <span className="font-medium">{r.itemNameEn}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{r.warehouseCode}</td>
                    <td className="px-4 py-2.5">
                      <span className={low ? "font-semibold text-destructive" : ""}>
                        {<Num value={r.quantity} />}
                      </span>{" "}
                      <span className="text-xs text-muted-foreground">{r.uomCode}</span>
                      {low ? (
                        <Badge variant="destructive" className="ml-2">
                          {t("lowStock")}
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{kindLabel(r.kind)}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {r.reorderLevel !== null ? <Num value={r.reorderLevel} /> : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ul className="flex flex-col gap-3 md:hidden">
          {rows.map((r) => {
            const low = r.reorderLevel !== null && r.quantity <= r.reorderLevel;
            return (
              <MobileCard
                key={`${r.stockItemId}>${r.warehouseId}`}
                title={r.itemNameEn}
                meta={<span className="font-mono">{r.itemCode}</span>}
                badge={low ? <Badge variant="destructive">{t("lowStock")}</Badge> : undefined}
                fields={[
                  {
                    label: t("colQuantity"),
                    value: (
                      <>
                        <span className={low ? "font-semibold text-destructive" : ""}>
                          <Num value={r.quantity} />
                        </span>{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          {r.uomCode}
                        </span>
                      </>
                    ),
                  },
                  {
                    label: t("colWarehouse"),
                    value: <span className="font-mono">{r.warehouseCode}</span>,
                  },
                  { label: t("colKind"), value: kindLabel(r.kind) },
                  {
                    label: t("colReorder"),
                    value: r.reorderLevel !== null ? <Num value={r.reorderLevel} /> : "—",
                  },
                ]}
              />
            );
          })}
        </ul>
        <Pagination page={page} total={allRows.length} pageSize={PAGE_SIZE} params={sp} />
        </>
      )}
    </div>
  );
}
