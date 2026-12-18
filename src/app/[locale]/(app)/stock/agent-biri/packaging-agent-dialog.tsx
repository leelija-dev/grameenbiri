"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger, Input, Label } from "@/components";
import { useTranslations } from "next-intl";

import { createPackagingAgentAction } from "../agent-biri/actions";

/**
 * Quick-create for a packaging agent (the person finished biri is handed to
 * for packing). Reachable from both Agent Biri and Packaged Product - they
 * share one action, which returns to whichever menu opened it.
 */
export function PackagingAgentDialog({ returnTo }: { returnTo: string }) {
  const t = useTranslations("Stock");

  return (
    <Dialog>
      <DialogTrigger render={<Button size="sm" variant="outline">{t("newPackagingAgent")}</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("newPackagingAgent")}</DialogTitle>
        </DialogHeader>
        <form action={createPackagingAgentAction} className="flex flex-col gap-4">
          <input type="hidden" name="returnTo" value={returnTo} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-code">{t("fieldCode")}</Label>
            <Input id="pa-code" name="code" required autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-name">{t("fieldNameEn")}</Label>
            <Input id="pa-name" name="name" required autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-phone">{t("fieldPhone")}</Label>
            <Input id="pa-phone" name="phone" type="tel" autoComplete="off" />
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
