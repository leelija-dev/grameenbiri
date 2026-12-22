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

import { createPackagingAgentAction, updatePackagingAgentAction } from "./actions";

type Agent = { id: string; code: string; name: string; phone: string | null };

/**
 * Create (no `agent`) or edit (`agent` given) for a packaging agent - the
 * person finished biri is handed to for packing. Hosted by BOTH stock menus
 * (quick-create from the header) and the management page (create in its
 * header, edit on every row); `returnTo` says which page to land back on,
 * and the action whitelists it.
 *
 * The code is the immutable handle: edit mode shows it read-only and the
 * update action ignores whatever comes back.
 */
export function PackagingAgentDialog({
  returnTo,
  agent,
}: {
  returnTo: string;
  agent?: Agent;
}) {
  const t = useTranslations("Stock");
  const editing = agent !== undefined;

  return (
    <Dialog>
      <DialogTrigger
        render={
          editing ? (
            <Button size="sm" variant="outline">
              {t("edit")}
            </Button>
          ) : (
            <Button size="sm" variant="outline">
              {t("newPackagingAgent")}
            </Button>
          )
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? t("edit") : t("newPackagingAgent")}</DialogTitle>
        </DialogHeader>
        <form
          action={editing ? updatePackagingAgentAction : createPackagingAgentAction}
          className="flex flex-col gap-4"
        >
          {editing ? <input type="hidden" name="id" value={agent.id} /> : null}
          <input type="hidden" name="returnTo" value={returnTo} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-code">{t("fieldCode")}</Label>
            <Input
              id="pa-code"
              name="code"
              required
              readOnly={editing}
              defaultValue={agent?.code ?? ""}
              autoComplete="off"
              className={editing ? "opacity-70" : undefined}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-name">{t("fieldNameEn")}</Label>
            <Input
              id="pa-name"
              name="name"
              required
              defaultValue={agent?.name ?? ""}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-phone">{t("fieldPhone")}</Label>
            <Input
              id="pa-phone"
              name="phone"
              type="tel"
              defaultValue={agent?.phone ?? ""}
              autoComplete="off"
            />
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{editing ? t("edit") : t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
