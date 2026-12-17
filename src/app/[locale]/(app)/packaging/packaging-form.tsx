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
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { formatNum, parseNum } from "@/lib/format";

import { correctPackagingAction, createPackagingAction } from "./actions";

type Entry = {
  id: string;
  entryDate: string;
  bindu: string;
  gram: string;
  filter: string;
  other: string;
  bag: string;
  work: string;
  payDate: string | null;
  payAmount: string;
  remarks: string | null;
};

type ItemOpt = { id: string; code: string; nameEn: string; uomCode: string };
type WhOpt = { id: string; code: string };
type Conversion = {
  /** Packet item the whole draw is posted back under (Admin > Conversion). */
  outputItemId?: string | null;
};

type SourceRow = { key: number; stockItemId: string; warehouseId: string; qty: string };

const BRANDS = ["bindu", "gram", "filter", "other"] as const;
type Brand = (typeof BRANDS)[number];

const BRAND_LABEL: Record<Brand, "colBindu" | "colGram" | "colFilter" | "colOther"> = {
  bindu: "colBindu",
  gram: "colGram",
  filter: "colFilter",
  other: "colOther",
};

/** Latin-or-Bengali digits -> number, with 0 for anything unusable. */
function n(value: string): number {
  const parsed = parseNum(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
const q3 = (v: number) => Math.round(v * 1000) / 1000;

/** Today in the USER's timezone - the page renders on the server, whose date
    can already be a day behind between 00:00 and 05:30 IST. */
function localToday(): string {
  const d = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Create (no `entry`) or admin-correct (`entry` given) packaging dialog.
 *
 * Create mode is the stock transaction: the source lines are the finished
 * biri drawn OUT of the warehouse (as received from agents), and their total
 * is posted back IN under the packet item set on /admin/conversion - one IN
 * line for the whole draw, because no brand split is recorded yet. The
 * source lines ARE the requirement, so their total is simply what was typed.
 * Edit mode is money only - counts and sources are locked because the stock
 * has already moved.
 */
export function PackagingDialog({
  entry,
  config,
  warehouses = [],
  items = [],
  balances = {},
}: {
  entry?: Entry;
  config?: Conversion;
  warehouses?: WhOpt[];
  items?: ItemOpt[];
  /** "itemId>warehouseId" -> quantity in the item's base uom. */
  balances?: Record<string, number>;
}) {
  const t = useTranslations("Packaging");
  const locale = useLocale();
  const editing = entry !== undefined;

  // Create-mode state: the source rows are a dynamic list, and the output
  // warehouse is where the packed product lands.
  const [rows, setRows] = useState<SourceRow[]>([
    {
      key: 1,
      stockItemId: items[0]?.id ?? "",
      warehouseId: warehouses[0]?.id ?? "",
      qty: "",
    },
  ]);
  const [outWh, setOutWh] = useState(warehouses[0]?.id ?? "");
  const [nextKey, setNextKey] = useState(2);
  // Today in the USER's timezone. The dialog subtree is never server-rendered
  // (Base UI's portal is closed until it opens), so this is always the
  // visitor's own date and can never mismatch a server snapshot.
  const today = editing ? entry.entryDate : localToday();

  const drawn = q3(rows.reduce((sum, r) => sum + n(r.qty), 0));
  // A line asking for more than the warehouse holds: flagged in the row, and
  // it blocks submit (the server refuses the same case atomically).
  const short = rows.filter(
    (r) => n(r.qty) > 0 && n(r.qty) > (balances[`${r.stockItemId}>${r.warehouseId}`] ?? 0),
  );
  const outputItemId = config?.outputItemId ?? "";
  const outputItem = items.find((it) => it.id === outputItemId);
  // Nothing to draw (no source line, or money-only entry) -> the entry needs
  // no output warehouse or packet item; otherwise both have to be there.
  const ready = editing
    ? true
    : short.length === 0 && (drawn <= 0 || (outWh !== "" && outputItemId !== ""));

  const outputHint =
    drawn <= 0
      ? t("outputNothing")
      : outputItemId === ""
        ? t("outputItemMissing")
        : outWh === ""
          ? t("outputWarehouseHint")
          : t("outputPost", {
              qty: formatNum(drawn, locale),
              item: outputItem ? `${outputItem.code} — ${outputItem.nameEn}` : "—",
              wh: warehouses.find((w) => w.id === outWh)?.code ?? "—",
            });

  return (
    <Dialog>
      <DialogTrigger
        render={
          editing ? (
            <Button size="sm" variant="outline">
              {t("edit")}
            </Button>
          ) : (
            <Button>{t("newEntry")}</Button>
          )
        }
      />
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? t("edit") : t("newEntry")}</DialogTitle>
        </DialogHeader>
        <form
          action={editing ? correctPackagingAction : createPackagingAction}
          className="flex flex-col gap-4"
        >
          {editing ? <input type="hidden" name="id" value={entry.id} /> : null}

          {/* One row per date (the sheet is day-wise); create defaults to today. */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              id="pk-date"
              name="entryDate"
              label={t("colEntryDate")}
              type="date"
              defaultValue={editing ? entry.entryDate : today}
              required
            />
            {editing ? (
              <Field id="pk-bag" name="bag" label={t("colBag")} type="decimal" defaultValue={entry.bag} />
            ) : null}
          </div>

          {/* Brand counts stay on the register but are no longer asked for:
              they read from the stored row while correcting. */}
          {editing ? (
            <div className="grid gap-3 sm:grid-cols-4">
              {BRANDS.map((brand) => (
                <div key={brand} className="flex flex-col gap-1.5">
                  <Label htmlFor={`pk-${brand}`}>{t(BRAND_LABEL[brand])}</Label>
                  <Input
                    id={`pk-${brand}`}
                    name={brand}
                    type="text"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    readOnly
                    value={entry[brand]}
                    placeholder="0"
                    className="opacity-70"
                  />
                </div>
              ))}
            </div>
          ) : null}

          {editing ? (
            <p className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
              {t("lockedNote")}
            </p>
          ) : (
            <>
              {/* --- source lines: the finished biri drawn OUT ------------ */}
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">{t("sourceSection")}</legend>
                <p className="mb-1 text-xs text-muted-foreground">{t("sourceSectionHint")}</p>
                {/* The action reads rows by index, so the count travels with them. */}
                <input type="hidden" name="src_count" value={rows.length} />
                {rows.map((row, i) => {
                  const available = balances[`${row.stockItemId}>${row.warehouseId}`] ?? 0;
                  const tooMuch = n(row.qty) > 0 && n(row.qty) > available;
                  const uom = items.find((it) => it.id === row.stockItemId)?.uomCode;
                  const availText = `${formatNum(q3(available), locale)}${uom ? ` ${uom}` : ""}`;
                  return (
                    <div key={row.key} className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_7rem_auto]">
                      <select
                        name={`src_item_${i}`}
                        value={row.stockItemId}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, stockItemId: e.target.value } : r)),
                          )
                        }
                        aria-label={t("sourceItem")}
                        className="h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
                      >
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.code} — {it.nameEn}
                          </option>
                        ))}
                      </select>
                      <select
                        name={`src_wh_${i}`}
                        value={row.warehouseId}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r, idx) => (idx === i ? { ...r, warehouseId: e.target.value } : r)),
                          )
                        }
                        aria-label={t("sourceWarehouse")}
                        className="h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
                      >
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.code}
                          </option>
                        ))}
                      </select>
                      <div className="flex flex-col gap-1">
                        <Input
                          name={`src_qty_${i}`}
                          type="text"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          value={row.qty}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r, idx) => (idx === i ? { ...r, qty: e.target.value } : r)),
                            )
                          }
                          placeholder="0"
                          aria-label={t("sourceQty")}
                          className={`h-10 ${tooMuch ? "border-destructive" : ""}`}
                        />
                        {n(row.qty) > 0 ? (
                          <span className={`text-xs ${tooMuch ? "text-destructive" : "text-muted-foreground"}`}>
                            {tooMuch
                              ? t("notEnoughStock", { available: availText })
                              : `${t("availableLabel")}: ${availText}`}
                          </span>
                        ) : null}
                      </div>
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
                  );
                })}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRows((prev) => [
                        ...prev,
                        {
                          key: nextKey,
                          stockItemId: items[0]?.id ?? "",
                          warehouseId: warehouses[0]?.id ?? "",
                          qty: "",
                        },
                      ]);
                      setNextKey((k) => k + 1);
                    }}
                  >
                    + {t("addSource")}
                  </Button>
                  <span className="text-sm font-medium text-muted-foreground">
                    {t("sourceTotal")}:{" "}
                    <span className="font-mono">{formatNum(drawn, locale)}</span>
                  </span>
                </div>
              </fieldset>

              {/* --- output: the packed product back into the warehouse --- */}
              <div className="flex flex-col gap-2">
                <Label htmlFor="pk-out-wh">{t("outputWarehouse")}</Label>
                <select
                  id="pk-out-wh"
                  name="outputWarehouseId"
                  value={outWh}
                  onChange={(e) => setOutWh(e.target.value)}
                  className="h-10 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">{t("outputWarehousePick")}</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code}
                    </option>
                  ))}
                </select>
                <p className={`text-xs ${ready ? "text-muted-foreground" : "text-destructive"}`}>
                  {outputHint}
                </p>
              </div>
            </>
          )}

          {/* Money: Work drives the running Balance (prev + work − pay). */}
          <div className="grid gap-3 sm:grid-cols-4">
            <Field id="pk-work" name="work" label={t("colWork")} type="decimal" defaultValue={editing ? entry.work : undefined} />
            <Field id="pk-paydate" name="payDate" label={t("colPayDate")} type="date" defaultValue={entry?.payDate ?? undefined} />
            <Field id="pk-pay" name="payAmount" label={t("colPay")} type="decimal" defaultValue={entry?.payAmount} />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pk-remarks">{t("colRemarks")}</Label>
              <Input id="pk-remarks" name="remarks" defaultValue={entry?.remarks ?? ""} autoComplete="off" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit" disabled={!ready}>
              {editing ? t("edit") : t("newEntry")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  id,
  name,
  label,
  type,
  defaultValue,
  required,
  readOnly,
}: {
  id: string;
  name: string;
  label: string;
  /** "date" | "decimal" (text + numeric keypad, accepts Bengali digits) */
  type: string;
  defaultValue?: string;
  required?: boolean;
  readOnly?: boolean;
}) {
  const numeric = type === "decimal";
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        type={numeric ? "text" : type}
        inputMode={numeric ? "decimal" : undefined}
        step={numeric ? "any" : undefined}
        min={numeric ? 0 : undefined}
        defaultValue={defaultValue ?? (numeric ? "0" : undefined)}
        required={required ?? false}
        readOnly={readOnly}
      />
    </div>
  );
}
