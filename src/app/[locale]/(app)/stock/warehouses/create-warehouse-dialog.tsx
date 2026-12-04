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

import { createWarehouseAction } from "./actions";

export function CreateWarehouseDialog() {
  const t = useTranslations("Stock");

  return (
    <Dialog>
      <DialogTrigger render={<Button>{t("createWarehouse")}</Button>} />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("createWarehouseTitle")}</DialogTitle>
        </DialogHeader>
        <form action={createWarehouseAction} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wh-code">{t("fieldWCode")}</Label>
            <Input id="wh-code" name="code" required autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wh-name-en">{t("fieldWNameEn")}</Label>
            <Input id="wh-name-en" name="nameEn" required autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wh-name-bn">{t("fieldWNameBn")}</Label>
            <Input id="wh-name-bn" name="nameBn" required autoComplete="off" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
