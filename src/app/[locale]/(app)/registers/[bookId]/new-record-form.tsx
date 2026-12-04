"use client";

import { Button } from "@/components";
import { useTranslations } from "next-intl";

import { createRecordAction } from "../actions";

/** Create one weekly record for an agent in the active week. */
export function NewRecordForm({
  bookId,
  weekStart,
  agents,
}: {
  bookId: string;
  weekStart: string;
  agents: { id: string; code: string; name: string }[];
}) {
  const t = useTranslations("Registers");
  if (!weekStart) return null;
  return (
    <form action={createRecordAction} className="flex items-center gap-2">
      <input type="hidden" name="bookId" value={bookId} />
      <input type="hidden" name="weekStart" value={weekStart} />
      <select
        name="agentId"
        required
        defaultValue=""
        aria-label={t("fieldAgent")}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm"
      >
        <option value="">{t("selectAgent")}</option>
        {agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.code} — {a.name}
          </option>
        ))}
      </select>
      <Button size="sm" type="submit">
        {t("createRecord")}
      </Button>
    </form>
  );
}
