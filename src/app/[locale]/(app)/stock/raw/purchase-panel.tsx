import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { Button, Input, Label, Pagination } from "@/components";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components";
import { Num } from "@/components/num";
import { Link } from "@/i18n/navigation";
import { MovementLedger } from "@/components/stock/movement-ledger";
import { PAGE_SIZE } from "@/lib/paginate";
import type { listPurchaseReceipts, ReceiptLineState } from "@/server/stock/purchases";

import { PurchaseForm } from "./purchase-form";
import { returnPurchaseAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string; kind: string };
type WhOpt = { id: string; code: string };
type UomOpt = { id: string; code: string };
type Receipt = Awaited<ReturnType<typeof listPurchaseReceipts>>[number];
type MovementRow = Parameters<typeof MovementLedger>[0]["movements"][number];

export type ReturnView = {
  receipt: { id: string; supplier: string | null; receiptDate: Date };
  lines: ReceiptLineState[];
};

/**
 * Purchase tab: the receipt form, the receipts list (each row opens its
 * return form), the return form itself when `?return=<receiptId>` is on the
 * URL, and this tab's slice of the ledger - purchase / purchase_return.
 */
export async function PurchasePanel({
  items,
  warehouses,
  uoms,
  canPurchase,
  receipts,
  receiptTotal,
  rpage,
  sp,
  returnView,
  movements,
  footer,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  uoms: UomOpt[];
  canPurchase: boolean;
  receipts: Receipt[];
  receiptTotal: number;
  rpage: number;
  sp: Record<string, string | string[] | undefined>;
  returnView: ReturnView | null;
  movements: MovementRow[];
  footer: ReactNode;
}) {
  const t = await getTranslations("Stock");

  return (
    <>
      {canPurchase && items.length > 0 && warehouses.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t("purchaseSection")}</h2>
            <p className="text-sm text-muted-foreground">{t("purchaseSectionHint")}</p>
          </div>
          <Dialog>
            <DialogTrigger render={<Button>{t("newPurchase")}</Button>} />
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>{t("purchaseSection")}</DialogTitle>
                <DialogDescription>{t("purchaseSectionHint")}</DialogDescription>
              </DialogHeader>
              <PurchaseForm items={items} warehouses={warehouses} uoms={uoms} />
            </DialogContent>
          </Dialog>
        </section>
      ) : !canPurchase ? (
        // Never hide the gate silently: an empty tab with no explanation is
        // exactly how "where do I enter a purchase?" happens.
        <p className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
          {t("noPurchasePermission")}
        </p>
      ) : null}

      {/* --- return one receipt ------------------------------------------ */}
      {returnView && returnView.lines.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="font-semibold">{t("returnSection")}</h2>
              <p className="text-sm text-muted-foreground">{t("returnSectionHint")}</p>
            </div>
            <Link
              href="/stock/raw?tab=purchase"
              className="rounded-md border border-border px-3 py-1 text-xs font-medium hover:border-primary/50"
            >
              {t("cancel")}
            </Link>
          </div>

          <form action={returnPurchaseAction} className="flex flex-col gap-4 p-5">
            <input type="hidden" name="receiptId" value={returnView.receipt.id} />
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{returnView.receipt.receiptDate.toISOString().slice(0, 10)}</span>{" "}
              · {returnView.receipt.supplier ?? "—"}
            </p>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">{t("colItem")}</th>
                    <th className="px-4 py-3">{t("colWarehouse")}</th>
                    <th className="px-4 py-3 text-right">{t("colPurchased")}</th>
                    <th className="px-4 py-3 text-right">{t("colReturned")}</th>
                    <th className="px-4 py-3 text-right">{t("colReturnable")}</th>
                    <th className="px-4 py-3">{t("colQty")}</th>
                  </tr>
                </thead>
                <tbody>
                  {returnView.lines.map((l, i) => (
                    <tr key={`${l.stockItemId}>${l.warehouseId}`} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-2.5">
                        <input type="hidden" name={`line_item_${i}`} value={l.stockItemId} />
                        <input type="hidden" name={`line_wh_${i}`} value={l.warehouseId} />
                        {/* Return in the item's base UoM - the unit every
                            quantity on this row (and the balances table) uses. */}
                        <input type="hidden" name={`line_uom_${i}`} value={l.uomId} />
                        <span className="font-mono text-xs text-muted-foreground">{l.itemCode}</span>{" "}
                        <span className="font-medium">{l.itemNameEn}</span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs">{l.warehouseCode}</td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <Num value={l.purchased} />{" "}
                        <span className="text-xs text-muted-foreground">{l.uomCode}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">
                        <Num value={l.returned} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <Num value={l.remaining} />
                      </td>
                      <td className="px-4 py-2.5">
                        <Input
                          name={`line_qty_${i}`}
                          type="text"
                          inputMode="decimal"
                          placeholder="0"
                          aria-label={t("colQty")}
                          className="h-10 w-28"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <input type="hidden" name="line_count" value={returnView.lines.length} />

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ret-note">{t("fieldNote")}</Label>
              <Input id="ret-note" name="note" autoComplete="off" />
            </div>
            <div className="flex justify-end">
              <Button type="submit">{t("returnSubmit")}</Button>
            </div>
          </form>
        </section>
      ) : null}

      {/* --- receipts ----------------------------------------------------- */}
      {receipts.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card">
          <div className="border-b border-border px-5 py-4">
            <h2 className="font-semibold">{t("receiptListTitle")}</h2>
          </div>
          <ul className="divide-y divide-border/50">
            {receipts.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-muted-foreground">
                    {r.receiptDate.toISOString().slice(0, 10)}
                  </span>
                  <span className="font-medium">{r.supplier ?? "—"}</span>
                  {r.totalAmount !== null ? (
                    <span className="font-mono text-muted-foreground">
                      ₹<Num value={Number(r.totalAmount)} />
                    </span>
                  ) : null}
                  {r.note ? (
                    <span className="max-w-48 truncate text-xs text-muted-foreground">{r.note}</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>{r.enteredBy?.name ?? "—"}</span>
                  {canPurchase ? (
                    <Link
                      href={`/stock/raw?tab=purchase&return=${r.id}`}
                      className="rounded-md border border-border px-2 py-1 font-medium hover:border-primary/50"
                    >
                      {t("returnSection")}
                    </Link>
                  ) : null}
                  {r.imageMime ? (
                    <a
                      href={`/stock/raw/receipt/${r.id}/image`}
                      className="rounded-md border border-border px-2 py-1 font-medium hover:border-primary/50"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t("viewImage")}
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <div className="px-5 pb-4">
            <Pagination page={rpage} total={receiptTotal} pageSize={PAGE_SIZE} params={sp} param="rpage" />
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{t("ledgerTitle")}</h2>
        <MovementLedger movements={movements} footer={footer} />
      </section>
    </>
  );
}
