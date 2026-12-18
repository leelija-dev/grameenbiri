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
 * Money + counts only (stock split 2026-12-17): the biri drawn OUT is
 * recorded by an assignment in Stock → Agent Biri and the packaged product
 * coming back IN by a batch receipt in Stock → Packaged Product, so this
 * form never touches stock. Edit mode locks counts (the sheet is day-wise
 * and other money rows read them) and is admin-only.
 */
export function PackagingDialog({ entry }: { entry?: Entry }) {
  const t = useTranslations("Packaging");
  const editing = entry !== undefined;

  // Today in the USER's timezone. The dialog subtree is never server-rendered
  // (Base UI's portal is closed until it opens), so this is always the
  // visitor's own date and can never mismatch a server snapshot.
  const today = editing ? entry.entryDate : localToday();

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
          ) : null}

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
            <Button type="submit">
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
