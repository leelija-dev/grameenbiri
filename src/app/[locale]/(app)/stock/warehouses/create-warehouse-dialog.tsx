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

import { createWarehouseAction, updateWarehouseAction } from "./actions";

type WarehouseOpt = {
  id: string;
  code: string;
  nameBn: string;
  nameEn: string;
  address: string | null;
};

/**
 * Create/edit warehouse. One component so the two forms cannot drift.
 *
 * `code` is the natural key (unique, referenced by display everywhere): it is
 * MINTED by createWarehouseAction as the next free `WH-###` (client request
 * 2026-12-22 - every code column is auto-generated), so create mode only
 * collects the names and the address, and edit mode renders the code
 * read-only while `updateWarehouseAction` ignores it outright.
 */
export function CreateWarehouseDialog({ warehouse }: { warehouse?: WarehouseOpt }) {
  const t = useTranslations("Stock");
  const editing = warehouse !== undefined;

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button variant={editing ? "outline" : undefined} size={editing ? "sm" : undefined}>
            {editing ? t("edit") : t("createWarehouse")}
          </Button>
        }
      />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? t("editWarehouseTitle") : t("createWarehouseTitle")}</DialogTitle>
        </DialogHeader>
        <form
          action={editing ? updateWarehouseAction : createWarehouseAction}
          className="flex flex-col gap-4"
        >
          {editing ? <input type="hidden" name="id" value={warehouse.id} /> : null}

          <div className="flex flex-col gap-1.5">
            {editing ? (
              <>
                <Label htmlFor="wh-code">{t("fieldWCode")}</Label>
                <Input
                  id="wh-code"
                  name="code"
                  defaultValue={warehouse.code}
                  readOnly
                  autoComplete="off"
                  className="font-mono"
                />
                <p className="text-xs text-muted-foreground">{t("codeImmutable")}</p>
              </>
            ) : (
              // No field to fill in: createWarehouseAction mints the next free
              // WH-### (client request 2026-12-22 - every code column is
              // generated), so only the names and the address are collected.
              <>
                <span className="flex select-none items-center gap-2 text-sm leading-none font-medium">
                  {t("fieldWCode")}
                </span>
                <p className="text-xs text-muted-foreground">{t("codeAuto", { pattern: "WH-001" })}</p>
              </>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wh-name-en">{t("fieldWNameEn")}</Label>
            <Input
              id="wh-name-en"
              name="nameEn"
              required
              autoComplete="off"
              defaultValue={warehouse?.nameEn}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wh-name-bn">{t("fieldWNameBn")}</Label>
            <Input
              id="wh-name-bn"
              name="nameBn"
              required
              autoComplete="off"
              defaultValue={warehouse?.nameBn}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wh-address">{t("fieldWAddress")}</Label>
            <Input
              id="wh-address"
              name="address"
              autoComplete="off"
              defaultValue={warehouse?.address ?? ""}
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{editing ? t("saveChanges") : t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
