"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components";
import { useTranslations } from "next-intl";
import { useId } from "react";

import {
  closeRecordAction,
  reopenRecordAction,
  saveFinalAction,
} from "@/app/[locale]/(app)/registers/actions";

type Labels = {
  saveFinal: string;
  saveFinalTitle: string;
  saveFinalWarn: string;
  closeWeek: string;
  closeTitle: string;
  closeWarn: string;
  reopen: string;
};

/**
 * Lifecycle buttons (PLAN M5): final-save carries THE warning the client
 * asked for ("after save cannot change again - ask the admin; double-check
 * before saving"). Each action is a hidden native form; the dialog's confirm
 * button associates via the HTML `form` attribute, so progressive
 * enhancement keeps working.
 */
export function RecordActions({
  recordId,
  returnTo,
  canEdit,
  canClose,
  isFinal,
  reopenOnly = false,
  labels: t,
}: {
  recordId: string;
  /** Where to land after saving: the agent page (or the old sheet URL). */
  returnTo: string;
  canEdit: boolean;
  canClose: boolean;
  isFinal: boolean;
  reopenOnly?: boolean;
  labels: Labels;
}) {
  const uid = useId();
  const tr = useTranslations("Registers");

  const saveFinalId = `${uid}-final`;
  const closeId = `${uid}-close`;
  const reopenId = `${uid}-reopen`;

  return (
    <div className="flex flex-wrap justify-end gap-3">
      {/* Final save */}
      {canEdit && !isFinal ? (
        <>
          <form id={saveFinalId} action={saveFinalAction} hidden>
            <input type="hidden" name="recordId" value={recordId} />
            <input type="hidden" name="returnTo" value={returnTo} />
          </form>
          <Dialog>
            <DialogTrigger render={<Button>{t.saveFinal}</Button>} />
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{t.saveFinalTitle}</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">{t.saveFinalWarn}</p>
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button variant="ghost" type="button">{tr("cancel")}</Button>} />
                <Button type="submit" form={saveFinalId}>
                  {t.saveFinal}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : null}

      {/* Close week */}
      {canClose && isFinal ? (
        <>
          <form id={closeId} action={closeRecordAction} hidden>
            <input type="hidden" name="recordId" value={recordId} />
            <input type="hidden" name="returnTo" value={returnTo} />
          </form>
          <Dialog>
            <DialogTrigger render={<Button variant="outline">{t.closeWeek}</Button>} />
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{t.closeTitle}</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">{t.closeWarn}</p>
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button variant="ghost" type="button">{tr("cancel")}</Button>} />
                <Button type="submit" form={closeId}>
                  {t.closeWeek}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : null}

      {/* Reopen (admin) */}
      {reopenOnly ? (
        <>
          <form id={reopenId} action={reopenRecordAction} hidden>
            <input type="hidden" name="recordId" value={recordId} />
            <input type="hidden" name="returnTo" value={returnTo} />
          </form>
          <Dialog>
            <DialogTrigger render={<Button variant="destructive" type="button">{t.reopen}</Button>} />
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{t.reopen}</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">{t.closeWarn}</p>
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button variant="ghost" type="button">{tr("cancel")}</Button>} />
                <Button type="submit" form={reopenId} variant="destructive">
                  {t.reopen}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : null}
    </div>
  );
}
