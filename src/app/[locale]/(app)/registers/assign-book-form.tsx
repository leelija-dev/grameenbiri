"use client";

import { Button } from "@/components";
import { useTranslations } from "next-intl";

import { assignBookAction } from "./actions";

/** Inline staff-assignment form on each book card (admin only). */
export function AssignBookForm({
  bookId,
  users,
  label,
}: {
  bookId: string;
  users: { id: string; name: string }[];
  label: string;
}) {
  const t = useTranslations("Registers");
  return (
    <form action={assignBookAction} className="flex items-center gap-1.5">
      <input type="hidden" name="id" value={bookId} />
      <select
        name="staffAccountId"
        defaultValue=""
        aria-label={label}
        className="h-9 max-w-36 rounded-md border border-input bg-background px-2 text-sm"
      >
        <option value="">{t("unassigned")}</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
      <Button size="sm" variant="outline" type="submit">
        {label}
      </Button>
    </form>
  );
}
