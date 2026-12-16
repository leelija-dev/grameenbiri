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
import { useState } from "react";

import { parseNum } from "@/lib/format";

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
  rates: { bindu: number; gram: number; filter: number; other: number };
  items: { bindu: string | null; gram: string | null; filter: string | null; other: string | null };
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

/**
 * Create (no `entry`) or admin-correct (`entry` given) packaging dialog.
 *
 * Create mode is also the stock transaction: it shows how much biri the brand
 * counts require (rates from /admin/conversion), collects the source lines
 * that must add up to exactly that, and previews the packets going back into
 * warehouse under each brand's mapped output item. Edit mode is money only -
 * counts and sources are locked because the stock has already moved.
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
  const editing = entry !== undefined;

  // Create-mode state. The four counts are controlled so the required-biri
  // total updates as the user types; the source rows are a dynamic list.
  const [counts, setCounts] = useState<Record<Brand, string>>({
    bindu: "",
    gram: "",
    filter: "",
    other: "",
  });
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

  const rates = config?.rates ?? { bindu: 0, gram: 0, filter: 0, other: 0 };
  const numeric: Record<Brand, number> = {
    bindu: n(counts.bindu),
    gram: n(counts.gram),
    filter: n(counts.filter),
    other: n(counts.other),
  };
  const required = q3(BRANDS.reduce((sum, b) => sum + numeric[b] * (rates[b] || 0), 0));
  const entered = q3(rows.reduce((sum, r) => sum + n(r.qty), 0));
  const remaining = q3(required - entered);

  const usedBrands = BRANDS.filter((b) => numeric[b] > 0);
  const anyBrand = usedBrands.length > 0;
  const unmapped = usedBrands.filter((b) => !config?.items[b]);
  const sourcesOk = Math.abs(remaining) < 0.0005;
  // A line asking for more than the warehouse holds: flagged in the row, and
  // it blocks submit (the server refuses the same case atomically).
  const short = rows.filter(
    (r) => n(r.qty) > 0 && n(r.qty) > (balances[`${r.stockItemId}>${r.warehouseId}`] ?? 0),
  );
  // Nothing to draw (no packets, or rates not configured yet) -> the entry is
  // a plain money row and needs no source line or output warehouse.
  const ready = editing
    ? true
    : !anyBrand
      ? true
      : unmapped.length === 0 && sourcesOk && short.length === 0 && outWh !== "";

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

          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="pk-date" name="entryDate" label={t("colEntryDate")} type="date" defaultValue={entry?.entryDate} required />
            <Field id="pk-bag" name="bag" label={t("colBag")} type="decimal" defaultValue={entry?.bag} />
            <Field id="pk-work" name="work" label={t("colWork")} type="decimal" defaultValue={entry?.work} />
          </div>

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
                  readOnly={editing}
                  value={editing ? entry[brand] : counts[brand]}
                  onChange={(e) => setCounts((prev) => ({ ...prev, [brand]: e.target.value }))}
                  placeholder="0"
                  className={editing ? "opacity-70" : undefined}
                />
              </div>
            ))}
          </div>

          {editing ? (
            <p className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
              {t("lockedNote")}
            </p>
          ) : (
            <>
              {/* --- required biri, from the global conversion rates ----- */}
              <div className="rounded-xl border border-border bg-background px-3 py-2 text-sm">
                <span className="text-muted-foreground">{t("requiredLabel")}: </span>
                <span className="font-mono font-medium">{required}</span>
                <span className="text-muted-foreground"> {t("biriUnit")}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{t("sourceHint")}</span>
              </div>

              {unmapped.length > 0 ? (
                <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {t("outputUnmapped", { brand: unmapped.map((b) => t(BRAND_LABEL[b])).join(", ") })}
                </p>
              ) : null}

              {/* --- source lines: must total the requirement ------------ */}
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">{t("sourceSection")}</legend>
                {/* The action reads rows by index, so the count travels with them. */}
                <input type="hidden" name="src_count" value={rows.length} />
                {rows.map((row, i) => {
                  const available = balances[`${row.stockItemId}>${row.warehouseId}`] ?? 0;
                  const tooMuch = n(row.qty) > 0 && n(row.qty) > available;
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
                              ? t("notEnoughStock", { available: String(q3(available)) })
                              : `${t("availableLabel")}: ${q3(available)}`}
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
                  <span
                    className={`text-sm font-medium ${Math.abs(remaining) < 0.0005 ? "text-muted-foreground" : "text-destructive"}`}
                  >
                    {t("enteredLabel")}: {entered} · {t("remainingLabel")}: {remaining}
                  </span>
                </div>
              </fieldset>

              {/* --- output: packets back into the warehouse ------------ */}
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

                {usedBrands.length > 0 ? (
                  <ul className="flex flex-col gap-1 text-sm">
                    {usedBrands.map((b) => (
                      <li key={b} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background px-3 py-1.5">
                        <span>
                          {t(BRAND_LABEL[b])}: <span className="font-mono">{numeric[b]}</span>
                        </span>
                        <span className="text-muted-foreground">
                          → {config?.items[b] ? (items.find((it) => it.id === config.items[b])?.code ?? "—") : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">{t("outputNone")}</p>
                )}
              </div>
            </>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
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
