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

import { recordMiscPaymentAction } from "./actions";

/**
 * Miscellaneous-payment dialog: the Payments page's only modal. Party-based
 * payments (purchase, return, agent, packaging) are recorded in their own
 * screens and appear in the history automatically - this form only captures
 * the "everything else" money with a free-text payee.
 */
export function MiscPaymentDialog() {
  const t = useTranslations("Payments");

  return (
    <Dialog>
      <DialogTrigger render={<Button>{t("newMiscPayment")}</Button>} />
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("newMiscPayment")}</DialogTitle>
        </DialogHeader>
        <form action={recordMiscPaymentAction} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mp-payee">{t("payee")}</Label>
            <Input id="mp-payee" name="payee" required autoComplete="off" />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mp-amount">{t("colAmountP")}</Label>
              <Input
                id="mp-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                min={0}
                step="any"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mp-method">{t("colMethod")}</Label>
              <select
                id="mp-method"
                name="method"
                defaultValue="cash"
                className="h-10 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="cash">{t("methodCash")}</option>
                <option value="bank">{t("methodBank")}</option>
                <option value="bKash">{t("methodBkash")}</option>
                <option value="nagad">{t("methodNagad")}</option>
                <option value="other">{t("methodOther")}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mp-date">{t("colEntryDate")}</Label>
              <Input id="mp-date" name="paidOn" type="date" required />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mp-note">{t("note")}</Label>
            <Input id="mp-note" name="note" autoComplete="off" />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{t("newMiscPayment")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
