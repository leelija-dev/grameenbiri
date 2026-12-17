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

import { createAgentAction } from "./actions";

type RawItem = { id: string; code: string; nameEn: string };

/** Create external agent (pay_per_biri + material list feeding the footer). */
export function CreateAgentDialog({ items }: { items: RawItem[] }) {
  const t = useTranslations("Registers");
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline">{t("fieldAgent")} +</Button>} />
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("fieldAgent")}</DialogTitle>
        </DialogHeader>
        <form action={createAgentAction} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-code">{t("fieldBookCode")}</Label>
              <Input id="ag-code" name="code" required autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-name">{t("fieldAgent")}</Label>
              <Input id="ag-name" name="name" required autoComplete="off" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-phone">{t("fieldPhone")}</Label>
              <Input id="ag-phone" name="phone" type="tel" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-rate">{t("payRate")}</Label>
              <Input id="ag-rate" name="payPerBiri" type="text" inputMode="decimal" step="any" min={0} required defaultValue="0.21" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ag-address">{t("fieldAddress")}</Label>
            <Input id="ag-address" name="address" autoComplete="off" />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t("fMaterial")}</legend>
            {items.map((it) => (
              <label key={it.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input type="checkbox" name="materials" value={it.id} className="size-4 accent-primary" />
                {it.code} — {it.nameEn}
              </label>
            ))}
          </fieldset>
          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
