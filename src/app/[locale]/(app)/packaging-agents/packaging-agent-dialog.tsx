"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
 * person finished biri is handed to for packing. Since client request
 * 2026-12-22 it is hosted only by the management page (create in its header,
 * edit on every row) and by the per-agent statement - the quick-create
 * buttons on the two stock menus are gone. `returnTo` says which page to land
 * back on, and the action whitelists it.
 *
 * The code is the immutable handle: it is MINTED by createPackagingAgent as
 * the next free `PA-###` (client request 2026-12-22 - every code column is
 * auto-generated), so create mode only collects the name and the phone, edit
 * mode shows the code read-only with the "cannot be changed" note, and the
 * update action ignores whatever comes back.
 *
 * `max-w-md` matters: `DialogContent` only sets a viewport-margin width, so
 * without a cap this dialog stretched nearly edge to edge (client request
 * 2026-12-22).
 */
export function PackagingAgentDialog({
  returnTo,
  agent,
}: {
  returnTo: string;
  agent?: Agent;
}) {
  const t = useTranslations("Packaging");
  const s = useTranslations("Stock");
  const editing = agent !== undefined;

  return (
    <Dialog>
      <DialogTrigger
        render={
          editing ? (
            <Button size="sm" variant="outline">
              {s("edit")}
            </Button>
          ) : (
            <Button size="sm" variant="outline">
              {t("newAgent")}
            </Button>
          )
        }
      />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? t("editAgent") : t("newAgent")}</DialogTitle>
          <DialogDescription>{editing ? t("editAgentHint") : t("agentsSubtitle")}</DialogDescription>
        </DialogHeader>
        <form
          action={editing ? updatePackagingAgentAction : createPackagingAgentAction}
          className="flex flex-col gap-4"
        >
          {editing ? <input type="hidden" name="id" value={agent.id} /> : null}
          <input type="hidden" name="returnTo" value={returnTo} />

          <div className="flex flex-col gap-1.5">
            {editing ? (
              <>
                <Label htmlFor="pa-code">{s("fieldCode")}</Label>
                <Input
                  id="pa-code"
                  name="code"
                  readOnly
                  defaultValue={agent.code}
                  autoComplete="off"
                  className="font-mono opacity-70"
                />
                <p className="text-xs text-muted-foreground">{s("codeImmutable")}</p>
              </>
            ) : (
              // No field to fill in: createPackagingAgent mints the next free
              // PA-### (client request 2026-12-22 - every code column is
              // generated), so only the name and the phone are collected.
              <>
                <span className="flex select-none items-center gap-2 text-sm leading-none font-medium">
                  {s("fieldCode")}
                </span>
                <p className="text-xs text-muted-foreground">{s("codeAuto", { pattern: "PA-001" })}</p>
              </>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-name">{s("fieldNameEn")}</Label>
            <Input
              id="pa-name"
              name="name"
              required
              defaultValue={agent?.name ?? ""}
              autoComplete="off"
              autoFocus={!editing}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pa-phone">{s("fieldPhone")}</Label>
            <Input
              id="pa-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              defaultValue={agent?.phone ?? ""}
              autoComplete="off"
              placeholder="017…"
            />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost">{s("cancel")}</Button>} />
            <Button type="submit">{editing ? s("edit") : s("create")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
