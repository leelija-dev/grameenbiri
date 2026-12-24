import { Button } from "@/components";

import { setRecipeStatusAction } from "./actions";

/** Tiny POST form for recipe status transitions (archive = soft delete,
 *  restore = its undo; there is no draft -> active hop to click through). */
export function SetStatusForm({
  id,
  status,
  label,
}: {
  id: string;
  status: string;
  label: string;
}) {
  return (
    <form action={setRecipeStatusAction} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <Button size="sm" variant="outline" type="submit">
        {label}
      </Button>
    </form>
  );
}
