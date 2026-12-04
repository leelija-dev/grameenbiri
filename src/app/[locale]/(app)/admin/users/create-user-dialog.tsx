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

import { createUserAction } from "./actions";

type RoleOption = { id: string; code: string; nameEn: string; nameBn: string };

/**
 * Create-user dialog (PLAN M10). Native <form action={serverAction}> -
 * progressive enhancement works without JS; the dialog is just chrome.
 */
export function CreateUserDialog({ roles }: { roles: RoleOption[] }) {
  const t = useTranslations("Admin");

  return (
    <Dialog>
      <DialogTrigger render={<Button>{t("createUser")}</Button>} />
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("createUserTitle")}</DialogTitle>
        </DialogHeader>
        <form action={createUserAction} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cu-name">{t("fieldName")}</Label>
            <Input id="cu-name" name="name" required autoComplete="off" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cu-email">{t("fieldEmail")}</Label>
              <Input id="cu-email" name="email" type="email" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cu-phone">{t("fieldPhone")}</Label>
              <Input id="cu-phone" name="phone" type="tel" autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cu-password">{t("fieldPassword")}</Label>
            <Input id="cu-password" name="password" type="password" required minLength={8} autoComplete="new-password" />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">{t("fieldRoles")}</legend>
            {roles.map((role) => (
              <label key={role.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input type="checkbox" name="roles" value={role.id} className="size-4 accent-primary" />
                {role.nameEn}
              </label>
            ))}
            <p className="text-xs text-muted-foreground">{t("selectRoles")}</p>
          </fieldset>
          <div className="flex justify-end gap-2 pt-2">
            <DialogClose
              render={<Button type="button" variant="ghost">{t("cancel")}</Button>}
            />
            <Button type="submit">{t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
