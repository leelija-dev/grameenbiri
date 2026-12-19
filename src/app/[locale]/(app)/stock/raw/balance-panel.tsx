import { Badge } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import type { BalanceRow } from "@/server/stock/movements";

/**
 * Balance tab (the default): the item × warehouse balances of the raw side.
 * The `rawBalances` heading is pinned by e2e (03-recipes) - keep it.
 */
export async function BalancePanel({ rows }: { rows: BalanceRow[] }) {
  const t = await getTranslations("Stock");

  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4">
        <h2 className="font-semibold">{t("rawBalances")}</h2>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{t("noBalances")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">{t("colItem")}</th>
                <th className="px-4 py-3">{t("colWarehouse")}</th>
                <th className="px-4 py-3">{t("colQuantity")}</th>
                <th className="px-4 py-3">{t("colKind")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const low = r.reorderLevel !== null && r.quantity <= r.reorderLevel;
                return (
                  <tr
                    key={`${r.stockItemId}>${r.warehouseId}`}
                    className="border-b border-border/50 last:border-0"
                  >
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-xs text-muted-foreground">{r.itemCode}</span>{" "}
                      <span className="font-medium">{r.itemNameEn}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{r.warehouseCode}</td>
                    <td className="px-4 py-2.5">
                      <span className={low ? "font-semibold text-destructive" : ""}>
                        <Num value={r.quantity} />
                      </span>{" "}
                      <span className="text-xs text-muted-foreground">{r.uomCode}</span>
                      {low ? (
                        <Badge variant="destructive" className="ml-2">
                          {t("lowStock")}
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {t(
                        (r.kind === "blend"
                          ? "kindBlend"
                          : r.kind === "packaging_material"
                            ? "kindPackaging"
                            : "kindRaw") as "kindRaw",
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
