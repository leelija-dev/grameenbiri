"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components";
import { useId } from "react";
import { useTranslations } from "next-intl";

import { settleAction } from "../actions";

/**
 * Settle (snapshot) the week's statement: the warning makes clear this
 * writes an immutable settlement row (PLAN §5.4).
 */
export function SettleButton({ agentId, weekStart, label }: { agentId: string; weekStart: string; label: string }) {
  const formId = useId();
  const t = useTranslations("Agents");
  return (
    <>
      <form id={formId} action={settleAction} hidden>
        <input type="hidden" name="agentId" value={agentId} />
        <input type="hidden" name="weekStart" value={weekStart} />
      </form>
      <Dialog>
        <DialogTrigger render={<Button size="sm">{label}</Button>} />
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("settleWarn", { week: weekStart })}
          </p>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit" form={formId}>
              {label}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
