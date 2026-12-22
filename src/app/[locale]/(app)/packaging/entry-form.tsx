"use client";

import { Button, Input, Label } from "@/components";
import { Link } from "@/i18n/navigation";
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
 * Money + counts only - the biri OUT is an assignment in Stock → Agent Biri,
 * so this form never touches stock (the packaged IN that used to mirror it
 * went away with the Packaged Product receipt tab). Edit mode locks the
 * brand counts (the sheet is day-wise and other money rows read them) and is
 * admin-only.
 */
export function EntryForm({
  edit,
  agentId,
  returnTo,
  cancelHref,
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
}) {
  const t = useTranslations("Packaging");
  const editing = edit !== null;
  const today = editing ? edit.entryDate : localToday();

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{editing ? t("edit") : t("newEntry")}</h2>
      <form
        action={editing ? correctPackagingAction : createPackagingAction}
        className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
      >
        {editing ? <input type="hidden" name="id" value={edit.id} /> : null}
        <input type="hidden" name="packagingAgentId" value={agentId} />
        <input type="hidden" name="returnTo" value={returnTo} />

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
                  value={edit[brand]}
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
