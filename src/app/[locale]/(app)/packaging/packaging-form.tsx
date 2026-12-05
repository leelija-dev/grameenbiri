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

/**
 * Create (no `entry`) or admin-correct (`entry` given) dialog. One shared
 * field set mirrors the packaging sheet columns exactly.
 */
export function PackagingDialog({ entry }: { entry?: Entry }) {
  const t = useTranslations("Packaging");
  const editing = entry !== undefined;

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
            <Field id="pk-bindu" name="bindu" label={t("colBindu")} type="decimal" defaultValue={entry?.bindu} />
            <Field id="pk-gram" name="gram" label={t("colGram")} type="decimal" defaultValue={entry?.gram} />
            <Field id="pk-filter" name="filter" label={t("colFilter")} type="decimal" defaultValue={entry?.filter} />
            <Field id="pk-other" name="other" label={t("colOther")} type="decimal" defaultValue={entry?.other} />
          </div>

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
            <Button type="submit">{editing ? t("edit") : t("newEntry")}</Button>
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
}: {
  id: string;
  name: string;
  label: string;
  /** "date" | "decimal" (text + numeric keypad, accepts Bengali digits) */
  type: string;
  defaultValue?: string;
  required?: boolean;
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
      />
    </div>
  );
}
