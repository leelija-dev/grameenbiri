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

import { createAgentAction, updateAgentAction } from "./actions";

type RawItem = { id: string; code: string; nameEn: string };

type ExistingAgent = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  payPerBiri: number;
};

/**
 * Create (no `agent`) or edit (`agent` given) dialog for an agent's basic
 * data. Editing is deliberately scalars-only: `code` is locked (it is the
 * unique handle other records quote) and the material list was fixed at
 * creation, so neither is posted back.
 */
export function AgentDialog({
  items,
  agent,
  returnTo,
}: {
  items?: RawItem[];
  agent?: ExistingAgent;
  /** Where a save lands, e.g. `/agents` or `/agents/<id>`. */
  returnTo?: string;
}) {
  const t = useTranslations("Registers");
  const editing = agent !== undefined;

  return (
    <Dialog>
      <DialogTrigger
        render={
          editing ? (
            <Button size="sm" variant="outline">
              {t("editAgent")}
            </Button>
          ) : (
            <Button variant="outline">{t("fieldAgent")} +</Button>
          )
        }
      />
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? t("editAgent") : t("fieldAgent")}</DialogTitle>
        </DialogHeader>
        <form
          action={editing ? updateAgentAction : createAgentAction}
          className="flex flex-col gap-4"
        >
          {editing ? (
            <>
              <input type="hidden" name="id" value={agent.id} />
              {returnTo ? <input type="hidden" name="returnTo" value={returnTo} /> : null}
            </>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-code">{t("fieldBookCode")}</Label>
              <Input
                id="ag-code"
                name="code"
                required
                autoComplete="off"
                defaultValue={agent?.code}
                disabled={editing}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-name">{t("fieldAgent")}</Label>
              <Input
                id="ag-name"
                name="name"
                required
                autoComplete="off"
                defaultValue={agent?.name}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-phone">{t("fieldPhone")}</Label>
              <Input
                id="ag-phone"
                name="phone"
                type="tel"
                autoComplete="off"
                defaultValue={agent?.phone ?? ""}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ag-rate">{t("payRate")}</Label>
              <Input
                id="ag-rate"
                name="payPerBiri"
                type="text"
                inputMode="decimal"
                step="any"
                min={0}
                required
                defaultValue={editing ? String(agent.payPerBiri) : "0.21"}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ag-address">{t("fieldAddress")}</Label>
            <Input
              id="ag-address"
              name="address"
              autoComplete="off"
              defaultValue={agent?.address ?? ""}
            />
          </div>
          {editing ? null : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t("fMaterial")}</legend>
              {(items ?? []).map((it) => (
                <label key={it.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    name="materials"
                    value={it.id}
                    className="size-4 accent-primary"
                  />
                  {it.code} — {it.nameEn}
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit">{editing ? t("saveChanges") : t("create")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
