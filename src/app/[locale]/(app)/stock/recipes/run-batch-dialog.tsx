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
import { parseNum } from "@/lib/format";
import { useMemo, useState } from "react";

import { runBatchAction } from "./actions";

type RawRow = { stockItemId: string; code: string; uomCode: string; ratio: number };
type WarehouseOpt = { id: string; code: string };

/**
 * Run-batch dialog (PLAN M4): user states output + loss, the dialog derives
 * input = output + loss and each raw requirement (ratio × input), showing
 * required-vs-available per raw. Server re-validates and runs the atomic
 * transaction on submit.
 */
export function RunBatchDialog({
  recipeId,
  recipeCode,
  raws,
  warehouses,
  balances,
}: {
  recipeId: string;
  recipeCode: string;
  raws: RawRow[];
  warehouses: WarehouseOpt[];
  /** "stockItemId>warehouseId" -> quantity (base uom) */
  balances: Record<string, number>;
}) {
  const t = useTranslations("Stock");
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [output, setOutput] = useState("");
  const [loss, setLoss] = useState("0");

  const inputQty = (parseNum(output) || 0) + (parseNum(loss) || 0);

  const requirements = useMemo(() => {
    if (inputQty <= 0) return null;
    // Largest ratio first; last absorbs the rounding remainder (mirrors server).
    const sorted = [...raws].sort((a, b) => b.ratio - a.ratio);
    let assigned = 0;
    return sorted.map((r, i) => {
      const qty =
        i === sorted.length - 1
          ? Math.round((inputQty - assigned) * 1000) / 1000
          : Math.round(((inputQty * r.ratio) / 100) * 1000) / 1000;
      assigned = Math.round((assigned + qty) * 1000) / 1000;
      const available = balances[`${r.stockItemId}>${warehouseId}`] ?? 0;
      return { ...r, qty, available, short: qty > available };
    });
  }, [inputQty, raws, warehouseId, balances]);

  const anyShort = requirements?.some((r) => r.short) ?? false;
  const valid = inputQty > 0 && !anyShort && raws.length > 0;

  return (
    <Dialog>
      <DialogTrigger render={<Button size="sm">{t("runBatch")}</Button>} />
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t("runBatchTitle")} — {recipeCode}
          </DialogTitle>
        </DialogHeader>
        <form action={runBatchAction} className="flex flex-col gap-4">
          <input type="hidden" name="recipeId" value={recipeId} />
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`bw-${recipeId}`}>{t("colWarehouse")}</Label>
              <select
                id={`bw-${recipeId}`}
                name="warehouseId"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="h-10 rounded-md border border-input bg-background px-2 text-sm"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`bo-${recipeId}`}>{t("fieldOutputQty")}</Label>
              <Input
                id={`bo-${recipeId}`}
                name="outputQty"
                type="text" inputMode="decimal"
                step="any"
                min={0}
                value={output}
                onChange={(e) => setOutput(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`bl-${recipeId}`}>{t("fieldLossQty")}</Label>
              <Input
                id={`bl-${recipeId}`}
                name="lossQty"
                type="text" inputMode="decimal"
                step="any"
                min={0}
                value={loss}
                onChange={(e) => setLoss(e.target.value)}
              />
            </div>
          </div>

          {/* Required vs available */}
          {requirements ? (
            <div className="rounded-xl border border-border bg-background p-3">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="pb-2">{t("colItem")}</th>
                    <th className="pb-2 text-right">{t("required")}</th>
                    <th className="pb-2 text-right">{t("available")}</th>
                  </tr>
                </thead>
                <tbody>
                  {requirements.map((r) => (
                    <tr key={r.stockItemId} className="border-b border-border/40 last:border-0">
                      <td className="py-1.5 font-mono text-xs">{r.code}</td>
                      <td className={`py-1.5 text-right font-mono ${r.short ? "text-destructive" : ""}`}>
                        {<Num value={r.qty} />} {r.uomCode}
                      </td>
                      <td className={`py-1.5 text-right font-mono ${r.short ? "text-destructive" : ""}`}>
                        {<Num value={r.available} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {anyShort ? (
                <p className="mt-2 text-sm text-destructive">{t("errBatchInsufficient")}</p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`bn-${recipeId}`}>{t("fieldBatchNote")}</Label>
            <Input id={`bn-${recipeId}`} name="note" autoComplete="off" />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit" disabled={!valid}>
              {t("runBatch")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
