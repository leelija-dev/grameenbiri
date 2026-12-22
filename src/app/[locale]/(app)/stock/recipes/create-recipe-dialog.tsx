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
import { useTranslations } from "next-intl";
import { parseNum } from "@/lib/format";
import { useState } from "react";

import { createRecipeAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; kind: string };

/**
 * Create-recipe dialog (PLAN M4): dynamic raw rows with a LIVE ratio-sum
 * badge - the server re-validates (must equal exactly 100) regardless.
 */
export function CreateRecipeDialog({ items }: { items: ItemOpt[] }) {
  const t = useTranslations("Stock");
  const [rows, setRows] = useState<{ stockItemId: string; ratio: string }[]>([
    { stockItemId: items[0]?.id ?? "", ratio: "" },
  ]);

  const raws = items.filter((i) => i.kind === "raw" || i.kind === "blend");
  const blends = items.filter((i) => i.kind === "blend" || i.kind === "finished");
  const outputOptions = blends.length > 0 ? blends : items;

  const sum = rows.reduce((acc, r) => acc + (parseNum(r.ratio) || 0), 0);
  const sumOk = Math.abs(sum - 100) < 0.0001 && rows.length > 0;

  return (
    <Dialog>
      <DialogTrigger render={<Button>{t("createRecipe")}</Button>} />
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("createRecipeTitle")}</DialogTitle>
        </DialogHeader>
        <form action={createRecipeAction} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              {/* No field to fill in: createRecipe mints the next free RCP-###
                  (client request 2026-12-22 - every code column is
                  generated), so only the yield is collected alongside. */}
              <span className="flex select-none items-center gap-2 text-sm leading-none font-medium">
                {t("fieldRecipeCode")}
              </span>
              <p className="text-xs text-muted-foreground">{t("codeAuto", { pattern: "RCP-001" })}</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="rc-yield">{t("fieldYield")}</Label>
              <Input id="rc-yield" name="expectedYieldPct" type="text" inputMode="decimal" min={0} max={100} step="any" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="rc-name-en">{t("fieldNameEn")}</Label>
              <Input id="rc-name-en" name="nameEn" required autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="rc-name-bn">{t("fieldNameBn")}</Label>
              <Input id="rc-name-bn" name="nameBn" required autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rc-output">{t("fieldOutputItem")}</Label>
            <select
              id="rc-output"
              name="outputStockItemId"
              required
              defaultValue={outputOptions[0]?.id ?? ""}
              className="h-10 rounded-md border border-input bg-background px-2 text-sm"
            >
              {outputOptions.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.code} — {i.nameEn}
                </option>
              ))}
            </select>
          </div>

          {/* min-w-0: as a flex item the fieldset's automatic minimum is its
              min-content, so it sized itself to 358px inside a 296px form and
              dragged the whole ratio row past the screen at 360px. With it,
              the fieldset stretches to the form and the select's own min-w-0
              lets the row shrink. */}
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t("fieldRatioItems")}</legend>
            {rows.map((row, i) => (
              <div key={i} className="flex items-center gap-2">
                <select
                  name="rawItem"
                  value={row.stockItemId}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, idx) => (idx === i ? { ...r, stockItemId: e.target.value } : r)),
                    )
                  }
                  aria-label={t("fieldItem")}
                  // min-w-0: a flex item will not shrink below its widest
                  // option, so at 360px this row pushed 46px past the dialog
                  // and the ratio-sum line was clipped at the screen edge.
                  className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                >
                  {raws.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.code} — {it.nameEn}
                    </option>
                  ))}
                </select>
                <Input
                  name="ratio"
                  type="text" inputMode="decimal"
                  step="any"
                  min={0}
                  max={100}
                  value={row.ratio}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, idx) => (idx === i ? { ...r, ratio: e.target.value } : r)),
                    )
                  }
                  placeholder="0"
                  aria-label="ratio"
                  className="w-28 shrink-0"
                />
                {rows.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    ×
                  </Button>
                ) : null}
              </div>
            ))}
            {/* flex-wrap: on a 320px screen the button and the sum line no
                longer fit side by side, so the sum drops below instead of
                being clipped. */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setRows((prev) => [...prev, { stockItemId: raws[0]?.id ?? "", ratio: "" }])
                }
              >
                + {t("addRaw")}
              </Button>
              <span
                className={`text-sm font-medium ${sumOk ? "text-muted-foreground" : "text-destructive"}`}
              >
                {t("ratioSum")}: {sum}% {!sumOk ? `(${t("ratioMustBe100")})` : ""}
              </span>
            </div>
          </fieldset>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit" disabled={!sumOk}>
              {t("create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
