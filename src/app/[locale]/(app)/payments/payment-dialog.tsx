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

import { recordPaymentAction } from "./actions";

type Party = { id: string; label: string };

/**
 * Record-payment dialog: party type switches the party list client-side;
 * server validates the polymorphic reference again on submit.
 */
export function PaymentDialog({
  agents,
  records,
  staff,
}: {
  agents: Party[];
  records: Party[];
  staff: Party[];
}) {
  const t = useTranslations("Payments");
  const [partyType, setPartyType] = useState("agent");

  const options = partyType === "agent" ? agents : partyType === "weekly_record" ? records : staff;

  return (
    <Dialog>
      <DialogTrigger render={<Button>{t("newPayment")}</Button>} />
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("newPayment")}</DialogTitle>
        </DialogHeader>
        <form action={recordPaymentAction} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-type">{t("colPartyType")}</Label>
              <select
                id="py-type"
                name="partyType"
                value={partyType}
                onChange={(e) => setPartyType(e.target.value)}
                className="h-10 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="agent">{t("partyAgent")}</option>
                <option value="weekly_record">{t("partyWeekly")}</option>
                <option value="staff">{t("partyStaff")}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-party">{t("colParty")}</Label>
              <select
                id="py-party"
                name="partyId"
                required
                defaultValue={options[0]?.id ?? ""}
                className="h-10 rounded-md border border-input bg-background px-2 text-sm"
              >
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-kind">{t("colKindP")}</Label>
              <select
                id="py-kind"
                name="kind"
                defaultValue="payment"
                className="h-10 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="payment">{t("kindPaymentP")}</option>
                <option value="advance">{t("kindAdvance")}</option>
                <option value="due">{t("kindDue")}</option>
                <option value="a_c_pay">{t("kindAcPay")}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-amount">{t("colAmountP")}</Label>
              <Input id="py-amount" name="amount" type="text" inputMode="decimal" min={0} step="any" required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-method">{t("colMethod")}</Label>
              <select
                id="py-method"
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
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-date">{t("colEntryDate")}</Label>
              <Input id="py-date" name="paidOn" type="date" required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="py-note">{t("note")}</Label>
              <Input id="py-note" name="note" autoComplete="off" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{t("newPayment")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
