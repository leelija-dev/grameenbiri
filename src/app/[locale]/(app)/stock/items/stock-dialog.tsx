"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from "@/components";
import { Num } from "@/components/num";
import { useTranslations } from "next-intl";

import { setItemStockAction } from "./actions";

type WarehouseStock = { warehouseId: string; code: string; quantity: number };

/**
 * The Items-page "Stock" cell: the item's total across active warehouses,
 * click to open a modal that sets each warehouse's balance absolutely.
 *
 * Saving posts Opening/Adjustment movements server-side (never a silent
 * overwrite), so the Movements ledger keeps matching the balance section.
 * Quantities are in the item's base unit.
 */
export function StockDialog({
  item,
  uomCode,
  total,
  warehouses,
}: {
  item: { id: string; code: string; nameEn: string };
  uomCode: string;
  total: number;
  warehouses: WarehouseStock[];
}) {
  const t = useTranslations("Stock");

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-auto gap-1 px-0 font-mono hover:underline"
            title={t("setStock")}
          >
            <Num value={total} />
            <span className="text-xs font-normal text-muted-foreground">{uomCode}</span>
          </Button>
        }
      />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("setStock")} — {item.code}
          </DialogTitle>
        </DialogHeader>
        <form action={setItemStockAction} className="flex flex-col gap-4">
          <input type="hidden" name="stockItemId" value={item.id} />
          <p className="text-sm text-muted-foreground">{t("stockHint", { uom: uomCode })}</p>

          <div className="flex flex-col gap-3">
            {warehouses.map((w) => (
              <div key={w.warehouseId} className="flex items-center gap-3">
                <Label
                  htmlFor={`wh-${w.warehouseId}`}
                  className="w-28 shrink-0 truncate font-mono text-xs"
                >
                  {w.code}
                </Label>
                <Input
                  id={`wh-${w.warehouseId}`}
                  name="qty"
                  type="text"
                  inputMode="decimal"
                  step="any"
                  required
                  autoComplete="off"
                  defaultValue={w.quantity}
                  className="flex-1"
                />
                {/* Parallel array: getAll("warehouseId")[i] pairs with getAll("qty")[i]. */}
                <input type="hidden" name="warehouseId" value={w.warehouseId} />
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{t("saveChanges")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
