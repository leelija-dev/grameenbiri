"use client";

import { useState } from "react";

import { Button, Input, Label } from "@/components";
import { Link } from "@/i18n/navigation";
import { parseNum } from "@/lib/format";
import { useTranslations } from "next-intl";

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

const BRANDS = ["bindu", "gram", "filter", "other"] as const;
type Brand = (typeof BRANDS)[number];

const BRAND_LABEL: Record<Brand, "colBindu" | "colGram" | "colFilter" | "colOther"> = {
  bindu: "colBindu",
  gram: "colGram",
  filter: "colFilter",
  other: "colOther",
};

/** Conversion mapping, so an unmapped counted brand is caught BEFORE submit -
 *  the server would answer err=conversion with the form emptied. */
type Conversion = {
  brandItems: Record<Brand, string | null>;
  outputItemId: string | null;
};

/** Today in the USER's timezone - a server-rendered default would read the
    server's clock, which can already be a day behind between 00:00 and
    05:30 IST. */
function localToday(): string {
  const d = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Packaging entry form, inline above the history (the modal it replaces,
 * client request 2026-12-21): create (no `edit`) or admin-correct (`edit`
 * prefilled, posted with `?edit=` so a refresh keeps editing).
 *
 * The biri OUT is an assignment in Stock → Agent Biri; the packaged IN is
 * posted by this entry itself (one `from_packaging` line per counted brand,
 * client decision 2026-12-23), so create mode asks for the brand counts and
 * the warehouse they land in. Edit mode locks the brand counts (the sheet is
 * day-wise, other money rows read them, and the stock has already moved) and
 * is admin-only.
 *
 * Every rejection the server can send back for this form is checked BEFORE
 * submit: a duplicate day, counts without a warehouse, a counted brand with
 * no mapping. A server round-trip resets the form, so blocking here is what
 * keeps what the user typed.
 */
export function EntryForm({
  edit,
  agentId,
  returnTo,
  cancelHref,
  warehouses,
  takenDates,
  conversion,
}: {
  /** The entry being corrected, or null for a fresh row. */
  edit: Entry | null;
  /** The agent whose statement hosts this form - stamped on new rows (and
      posted as the fallback landing target; corrections keep the row's own). */
  agentId: string;
  /** Where to land after saving - the current view WITHOUT `edit`. */
  returnTo: string;
  /** The same view with `edit` dropped (Cancel). */
  cancelHref: string;
  /** Warehouses the packaged product can land in (create mode only). */
  warehouses: { id: string; code: string }[];
  /** Dates this agent already has a row for - the one-per-day rule. */
  takenDates: string[];
  /** Brand -> item and packet item, for the pre-submit mapping check. */
  conversion: Conversion;
}) {
  const t = useTranslations("Packaging");
  const editing = edit !== null;
  const today = editing ? edit.entryDate : localToday();
  const [problem, setProblem] = useState<string | null>(null);

  /** Everything that would come back as `?err=` - checked here so a rejected
      submit never empties the fields the user filled in. */
  function preflight(fd: FormData): string | null {
    const date = String(fd.get("entryDate") ?? "");
    // The edited row's own day is not a clash - corrections keep their date.
    if (!date || (takenDates.includes(date) && date !== edit?.entryDate)) return t("errDate");
    if (editing) return null; // counts are read-only and stock already moved

    const counts = BRANDS.map((brand) => parseNum(String(fd.get(brand) ?? "")) || 0);
    if (!counts.some((count) => count > 0)) return null; // money-only row
    if (!String(fd.get("outputWarehouseId") ?? "")) return t("errOutput");
    const unmapped = counts.some(
      (count, i) => count > 0 && !conversion.brandItems[BRANDS[i]] && !conversion.outputItemId,
    );
    return unmapped ? t("errConversion") : null;
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{editing ? t("edit") : t("newEntry")}</h2>
      <form
        action={editing ? correctPackagingAction : createPackagingAction}
        onSubmit={(e) => {
          const found = preflight(new FormData(e.currentTarget));
          if (found) {
            e.preventDefault();
            setProblem(found);
          } else {
            setProblem(null);
          }
        }}
        className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
      >
        {editing ? <input type="hidden" name="id" value={edit.id} /> : null}
        <input type="hidden" name="packagingAgentId" value={agentId} />
        <input type="hidden" name="returnTo" value={returnTo} />

        {problem ? (
          <p
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {problem}
          </p>
        ) : null}

        {/* One row per date (the sheet is day-wise); create defaults to today. */}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field
            id="pk-date"
            name="entryDate"
            label={t("colEntryDate")}
            type="date"
            defaultValue={today}
            required
          />
          {editing ? (
            <Field id="pk-bag" name="bag" label={t("colBag")} type="decimal" defaultValue={edit.bag} />
          ) : null}
        </div>

        {/* Brand counts: the packets this row packed - editable on create
            (they are what lands in stock), read-only while correcting. */}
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
                defaultValue={editing ? edit[brand] : "0"}
                placeholder="0"
                className={editing ? "opacity-70" : undefined}
              />
            </div>
          ))}
        </div>

        {/* Where those packets land. Only required when there are counts -
            a money-only row posts no stock and needs no warehouse. */}
        {!editing ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pk-out-wh">{t("outputWarehouse")}</Label>
            <select
              id="pk-out-wh"
              name="outputWarehouseId"
              defaultValue=""
              className="h-10 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">{t("outputWarehousePick")}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">{t("outputWarehouseHint")}</p>
          </div>
        ) : null}

        {editing ? (
          <p className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
            {t("lockedNote")}
          </p>
        ) : null}

        {/* Money: Work drives the running Balance (prev + work − pay). */}
        <div className="grid gap-3 sm:grid-cols-4">
          <Field
            id="pk-work"
            name="work"
            label={t("colWork")}
            type="decimal"
            defaultValue={editing ? edit.work : undefined}
          />
          <Field
            id="pk-paydate"
            name="payDate"
            label={t("colPayDate")}
            type="date"
            defaultValue={edit?.payDate ?? undefined}
          />
          <Field
            id="pk-pay"
            name="payAmount"
            label={t("colPay")}
            type="decimal"
            defaultValue={edit?.payAmount}
          />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pk-remarks">{t("colRemarks")}</Label>
            <Input
              id="pk-remarks"
              name="remarks"
              defaultValue={edit?.remarks ?? ""}
              autoComplete="off"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          {editing ? (
            <Link
              href={cancelHref}
              className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:border-primary/50"
            >
              {t("cancel")}
            </Link>
          ) : null}
          <Button type="submit">{editing ? t("save") : t("newEntry")}</Button>
        </div>
      </form>
    </section>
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
        className="h-10"
      />
    </div>
  );
}
