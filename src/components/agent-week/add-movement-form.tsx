import {
  addMovementAction,
  deleteMovementAction,
  updateMovementAction,
} from "@/app/[locale]/(app)/agents/actions";
import { Link } from "@/i18n/navigation";

type ItemOpt = { id: string; code: string; nameEn: string };
type WhOpt = { id: string; code: string };

export type EditMovement = {
  movementId: string;
  /** The day the hand-over happened - shown, but locked while editing. */
  occurredAtIso: string;
  stockItemId: string;
  warehouseId: string | null;
  qty: number;
  note: string | null;
};

/**
 * Give material to the agent (client request 2026-12-21: ONE hand-over per
 * save, its history listed below). There is no kind picker: every entry is a
 * `given` row, and the server posts the matching `to_agent` warehouse
 * outflow in the same transaction - the form's date picks both the report's
 * day row and the week record the row lives on (created on first use).
 *
 * `edit` prefills from a history row (`?edit=`): only QTY and NOTE stay
 * editable there, because correcting those posts a compensating stock
 * movement for the difference, while the date/item/warehouse are what the
 * row IS - they render disabled for context. Delete reverses everything the
 * row moved out of the warehouse first.
 */
export function AddMovementForm({
  agentId,
  returnTo,
  edit,
  items,
  warehouses,
  labels,
}: {
  agentId: string;
  /** Where to land after saving: the agent page's tab + filters, no `edit`. */
  returnTo: string;
  /** The history row being edited, or null for a fresh hand-over. */
  edit: EditMovement | null;
  items: ItemOpt[];
  warehouses: WhOpt[];
  labels: {
    item: string;
    qty: string;
    warehouse: string;
    note: string;
    date: string;
    add: string;
    save: string;
    delete: string;
    cancel: string;
  };
}) {
  const today = new Date().toISOString().slice(0, 10);
  const field = "h-10 rounded-md border border-input bg-background px-2 text-sm";

  return (
    <div className="flex flex-col gap-3">
      <form
        action={edit ? updateMovementAction : addMovementAction}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background p-3"
      >
        <input type="hidden" name="agentId" value={agentId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        {edit ? <input type="hidden" name="movementId" value={edit.movementId} /> : null}

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-date">
            {labels.date}
          </label>
          <input
            id="mv-date"
            name="occurredAt"
            type="date"
            defaultValue={edit?.occurredAtIso ?? today}
            disabled={Boolean(edit)}
            className={field}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-wh">
            {labels.warehouse}
          </label>
          <select
            id="mv-wh"
            name="warehouseId"
            disabled={Boolean(edit)}
            defaultValue={edit?.warehouseId ?? undefined}
            className={field}
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-item">
            {labels.item}
          </label>
          <select
            id="mv-item"
            name="stockItemId"
            disabled={Boolean(edit)}
            defaultValue={edit?.stockItemId ?? undefined}
            className={field}
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.code} — {i.nameEn}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-qty">
            {labels.qty}
          </label>
          <input
            id="mv-qty"
            name="qty"
            type="text"
            inputMode="decimal"
            min={0}
            step="any"
            required
            defaultValue={edit ? String(edit.qty) : ""}
            className={`${field} w-32 font-mono`}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-note">
            {labels.note}
          </label>
          <input
            id="mv-note"
            name="note"
            defaultValue={edit?.note ?? ""}
            autoComplete="off"
            className={`${field} w-48`}
          />
        </div>
        <button
          type="submit"
          className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {edit ? labels.save : labels.add}
        </button>
      </form>

      {/* Delete is its own form - a form cannot nest inside the one above. */}
      {edit ? (
        <form action={deleteMovementAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="movementId" value={edit.movementId} />
          <input type="hidden" name="agentId" value={agentId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <button
            type="submit"
            className="h-9 rounded-md border border-destructive/40 px-3 text-xs font-medium text-destructive hover:bg-destructive/10"
          >
            {labels.delete}
          </button>
          <Link
            href={returnTo}
            className="inline-flex h-9 items-center rounded-md border border-border px-3 text-xs font-medium hover:border-primary/50"
          >
            {labels.cancel}
          </Link>
        </form>
      ) : null}
    </div>
  );
}
