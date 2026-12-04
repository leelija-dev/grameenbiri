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

import { createBookAction } from "./actions";

export function CreateBookDialog({ users }: { users: { id: string; name: string }[] }) {
  const t = useTranslations("Registers");
  return (
    <Dialog>
      <DialogTrigger render={<Button>{t("createBook")}</Button>} />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("createBookTitle")}</DialogTitle>
        </DialogHeader>
        <form action={createBookAction} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bk-code">{t("fieldBookCode")}</Label>
            <Input id="bk-code" name="code" required autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bk-name">{t("fieldBookName")}</Label>
            <Input id="bk-name" name="name" required autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bk-staff">{t("fieldAssignTo")}</Label>
            <select
              id="bk-staff"
              name="staffAccountId"
              defaultValue=""
              className="h-10 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">{t("unassigned")}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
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
