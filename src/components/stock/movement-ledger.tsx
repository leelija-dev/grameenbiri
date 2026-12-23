import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { Badge, MobileCard } from "@/components";
import { Num } from "@/components/num";
import type { listMovements } from "@/server/stock/movements";

type MovementRow = Awaited<ReturnType<typeof listMovements>>[number];

const KIND_LABEL: Record<string, string> = {
  opening: "kindOpening",
  purchase: "kindPurchase",
  purchase_return: "kindPurchaseReturn",
  mix_in: "kindMixIn",
  mix_out: "kindMixOut",
  return: "kindReturn",
  adjustment: "kindAdjustment",
};

export { KIND_LABEL };

/**
 * The movement table (desktop) + cards (below md), shared by every panel
 * that shows movements: the Adjustment/Purchase/Blend mini-ledgers and the
 * full Ledger tab. Server component - it fetches its own Stock translator
 * so callers don't thread `t` through their props.
 */
export async function MovementLedger({
  movements,
  footer,
}: {
  movements: MovementRow[];
  /** Pagination row (the caller keeps the tab + filter params). */
  footer?: ReactNode;
}) {
  const t = await getTranslations("Stock");

  if (movements.length === 0) {
    return (
      <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        {t("noMovements")}
      </p>
    );
  }

  const kindLabel = (kind: string) =>
    t((KIND_LABEL[kind] ?? "kindOpening") as "kindOpening");

  return (
    <>
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{t("colWhen")}</th>
              <th className="px-4 py-3">{t("colType")}</th>
              <th className="px-4 py-3">{t("colItem")}</th>
              <th className="px-4 py-3">{t("colWarehouse")}</th>
              <th className="px-4 py-3 text-right">{t("colQty")}</th>
              <th className="px-4 py-3">{t("colBy")}</th>
              <th className="px-4 py-3">{t("colNote")}</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((m) => (
              <tr key={m.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                  {m.displayDate.toLocaleDateString()}
                </td>
                <td className="px-4 py-2.5">
                  <Badge variant="secondary">{kindLabel(m.kind)}</Badge>
                </td>
                <td className="px-4 py-2.5">
                  <span className="font-mono text-xs text-muted-foreground">{m.stockItem.code}</span>{" "}
                  {m.stockItem.nameEn}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs">{m.warehouse.code}</td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={Number(m.quantity)} />{" "}
                  <span className="text-xs text-muted-foreground">{m.stockItem.uom.code}</span>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{m.enteredBy?.name ?? "—"}</td>
                <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                  {m.note ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {movements.map((m) => (
          <MobileCard
            key={m.id}
            title={m.stockItem.nameEn}
            meta={<span className="font-mono">{m.stockItem.code}</span>}
            badge={<Badge variant="secondary">{kindLabel(m.kind)}</Badge>}
            fields={[
              {
                label: t("colWhen"),
                value: (
                  <span className="text-xs font-normal text-muted-foreground">
                    {m.displayDate.toLocaleDateString()}
                  </span>
                ),
              },
              {
                label: t("colWarehouse"),
                value: <span className="font-mono">{m.warehouse.code}</span>,
              },
              {
                label: t("colQty"),
                value: (
                  <>
                    <Num value={Number(m.quantity)} />{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {m.stockItem.uom.code}
                    </span>
                  </>
                ),
              },
              { label: t("colBy"), value: m.enteredBy?.name ?? "—" },
              { label: t("colNote"), value: m.note ?? "—", full: true },
            ]}
          />
        ))}
      </ul>

      {footer}
    </>
  );
}
