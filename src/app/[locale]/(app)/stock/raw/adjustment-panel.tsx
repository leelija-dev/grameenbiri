import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components";
import { MovementForm } from "@/components/stock/movement-form";
import { MovementLedger } from "@/components/stock/movement-ledger";
import type { ConversionEdge } from "@/server/stock/uom";

import { recordCorrectionAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string; kind: string };
type WhOpt = { id: string; code: string };
type UomOpt = { id: string; code: string };
type MovementRow = Parameters<typeof MovementLedger>[0]["movements"][number];

/**
 * Adjustment tab: set an opening balance or correct the current one with a
 * reason (the correction form), plus this tab's slice of the ledger -
 * opening / adjustment / return, the kinds only this form posts.
 */
export async function AdjustmentPanel({
  items,
  warehouses,
  uoms,
  edges,
  balances,
  movements,
  footer,
  canWrite,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  uoms: UomOpt[];
  edges: ConversionEdge[];
  balances: Record<string, number>;
  movements: MovementRow[];
  footer: ReactNode;
  canWrite: boolean;
}) {
  const t = await getTranslations("Stock");

  return (
    <>
      {canWrite && items.length > 0 && warehouses.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t("adjustmentSection")}</h2>
            <p className="text-sm text-muted-foreground">{t("adjustmentSectionHint")}</p>
          </div>
          <Dialog>
            <DialogTrigger render={<Button>{t("newAdjustment")}</Button>} />
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>{t("adjustmentSection")}</DialogTitle>
                <DialogDescription>{t("adjustmentSectionHint")}</DialogDescription>
              </DialogHeader>
              <MovementForm
                items={items}
                warehouses={warehouses}
                uoms={uoms}
                edges={edges}
                balances={balances}
                kinds={["opening", "adjustment", "return"]}
                action={recordCorrectionAction}
              />
            </DialogContent>
          </Dialog>
        </section>
      ) : !canWrite ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
          {t("noWritePermission")}
        </p>
      ) : null}

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{t("ledgerTitle")}</h2>
        <MovementLedger movements={movements} footer={footer} />
      </section>
    </>
  );
}
