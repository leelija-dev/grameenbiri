"use client";

import { Button, Input, Label } from "@/components";
import { parseNum } from "@/lib/format";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { createPurchaseAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type WhOpt = { id: string; code: string };
type UomOpt = { id: string; code: string };

type Line = { key: number; stockItemId: string; warehouseId: string; uomId: string; qty: string; amount: string };

/**
 * Purchase receipt form (Stock → Raw Material). One row = one `purchase`
 * movement, so a receipt of "2 bag tobacco + 300 g leaf" is two rows rather
 * than a mixed-UoM line - each row names its own warehouse, which a
 * mixed-UoM line cannot do. The image is a plain file input: the server
 * action receives it as FormData File and validates mime + size.
 */
export function PurchaseForm({
  items,
  warehouses,
  uoms,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  uoms: UomOpt[];
}) {
  const t = useTranslations("Stock");
  const [rows, setRows] = useState<Line[]>([
    {
      key: 1,
      stockItemId: items[0]?.id ?? "",
      warehouseId: warehouses[0]?.id ?? "",
      uomId: items[0]?.uomId ?? "",
      qty: "",
      amount: "",
    },
  ]);
  const [nextKey, setNextKey] = useState(2);
  const [fileName, setFileName] = useState("");
  // Header total follows the sum of the line amounts until the user types
  // their own (then their value wins - an override like a bill's grand total).
  const [totalTouched, setTotalTouched] = useState(false);
  const [manualTotal, setManualTotal] = useState("");

  const patch = (i: number, p: Partial<Line>) =>
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...p } : r)));

  const uomOf = (itemId: string) => items.find((it) => it.id === itemId)?.uomId ?? "";

  const ready = rows.length > 0 && rows.every((r) => r.stockItemId && r.warehouseId && r.qty !== "");

  const computedTotal = rows.reduce((sum, r) => {
    const v = parseNum(r.amount);
    return sum + (Number.isFinite(v) && v > 0 ? v : 0);
  }, 0);
  const totalValue = totalTouched ? manualTotal : computedTotal > 0 ? String(computedTotal) : "";

  return (
    // No card styling: the Purchase panel puts this form in a Dialog, whose
    // popup already provides the surface (same as create-recipe-dialog).
    <form
      action={createPurchaseAction}
      className="flex flex-col gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-supplier">{t("fieldSupplier")}</Label>
          <Input id="pr-supplier" name="supplier" autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-date">{t("fieldDate")}</Label>
          <Input id="pr-date" name="receiptDate" type="date" required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-amount">{t("fieldTotalAmount")}</Label>
          <Input
            id="pr-amount"
            name="totalAmount"
            type="text"
            inputMode="decimal"
            placeholder="0"
            value={totalValue}
            onChange={(e) => {
              setTotalTouched(true);
              setManualTotal(e.target.value);
            }}
          />
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("fieldPurchaseLines")}</legend>
        {/* The action reads rows by index, so the count travels with them. */}
        <input type="hidden" name="line_count" value={rows.length} />
        {/* Column labels share the rows' grid so each header sits above its
            control. Hidden on mobile, where the grid stacks single-column. */}
        <div className="hidden min-w-0 grid-cols-[1fr_1fr_6rem_7rem_6rem_auto] gap-2 sm:grid">
          <span className="text-xs font-medium text-muted-foreground">{t("fieldItem")}</span>
          <span className="text-xs font-medium text-muted-foreground">{t("fieldWarehouse")}</span>
          <span className="text-xs font-medium text-muted-foreground">{t("colUom")}</span>
          <span className="text-xs font-medium text-muted-foreground">{t("colQty")}</span>
          <span className="text-xs font-medium text-muted-foreground">{t("fieldLineAmount")}</span>
          <span aria-hidden="true" />
        </div>
        {rows.map((row, i) => (
          <div key={row.key} className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_6rem_7rem_6rem_auto]">
            <select
              name={`line_item_${i}`}
              value={row.stockItemId}
              onChange={(e) => patch(i, { stockItemId: e.target.value, uomId: uomOf(e.target.value) })}
              aria-label={t("fieldItem")}
              className="h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
            >
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.code} — {it.nameEn}
                </option>
              ))}
            </select>
            <select
              name={`line_wh_${i}`}
              value={row.warehouseId}
              onChange={(e) => patch(i, { warehouseId: e.target.value })}
              aria-label={t("fieldWarehouse")}
              className="h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
            <select
              name={`line_uom_${i}`}
              value={row.uomId}
              onChange={(e) => patch(i, { uomId: e.target.value })}
              aria-label={t("colUom")}
              className="h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
            >
              {uoms.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code}
                </option>
              ))}
            </select>
            <Input
              name={`line_qty_${i}`}
              type="text"
              inputMode="decimal"
              step="any"
              min={0}
              value={row.qty}
              onChange={(e) => patch(i, { qty: e.target.value })}
              placeholder="0"
              aria-label={t("colQty")}
              className="h-10"
            />
            <Input
              name={`line_amount_${i}`}
              type="text"
              inputMode="decimal"
              step="any"
              min={0}
              value={row.amount}
              onChange={(e) => patch(i, { amount: e.target.value })}
              placeholder="0"
              aria-label={t("fieldLineAmount")}
              className="h-10"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={rows.length === 1}
              onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
            >
              ×
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            setRows((prev) => [
              ...prev,
              {
                key: nextKey,
                stockItemId: items[0]?.id ?? "",
                warehouseId: warehouses[0]?.id ?? "",
                uomId: items[0]?.uomId ?? "",
                qty: "",
                amount: "",
              },
            ]);
            setNextKey((k) => k + 1);
          }}
        >
          + {t("addLine")}
        </Button>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-image">{t("fieldReceiptImage")}</Label>
          <Input
            id="pr-image"
            name="image"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")}
          />
          <p className="text-xs text-muted-foreground">
            {fileName ? `${t("imageSelected")}: ${fileName}` : t("imageHint")}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-note">{t("fieldNote")}</Label>
          <Input id="pr-note" name="note" autoComplete="off" />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={!ready}>
          {t("savePurchase")}
        </Button>
      </div>
    </form>
  );
}
