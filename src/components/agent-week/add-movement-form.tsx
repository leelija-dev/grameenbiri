import { addMovementAction } from "@/app/[locale]/(app)/agents/actions";

type ItemOpt = { id: string; code: string; nameEn: string };
type WhOpt = { id: string; code: string };

/**
 * Give material to the agent. There is no kind picker: every entry is a
 * `given` row, and the server posts the matching `to_agent` warehouse
 * outflow in the same transaction - opening arrives via carry-forward and
 * return/receive are gone for raw material (client decision 2026-12-18).
 */
export function AddMovementForm({
  recordId,
  returnTo,
  items,
  warehouses,
  labels,
}: {
  recordId: string;
  /** Where to land after saving: the agent page (or the old sheet URL). */
  returnTo: string;
  items: ItemOpt[];
  warehouses: WhOpt[];
  labels: {
    item: string;
    qty: string;
    warehouse: string;
    note: string;
    add: string;
  };
}) {
  return (
    <form
      action={addMovementAction}
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background p-3"
    >
      <input type="hidden" name="recordId" value={recordId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-wh">
          {labels.warehouse}
        </label>
        <select
          id="mv-wh"
          name="warehouseId"
          className="h-10 rounded-md border border-input bg-background px-2 text-sm"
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
          className="h-10 rounded-md border border-input bg-background px-2 text-sm"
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
          className="h-10 w-32 rounded-md border border-input bg-background px-2 font-mono"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="mv-note">
          {labels.note}
        </label>
        <input
          id="mv-note"
          name="note"
          autoComplete="off"
          className="h-10 w-40 rounded-md border border-input bg-background px-2 text-sm"
        />
      </div>
      <button
        type="submit"
        className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        {labels.add}
      </button>
    </form>
  );
}
