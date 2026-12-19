import { saveEntriesAction } from "@/app/[locale]/(app)/agents/actions";
import { Num } from "@/components/num";

type DayRow = {
  iso: string;
  label: string;
  net: number | null;
  scrap: number | null;
  total: number | null;
  note: string | null;
};

type PickerOpt = { id: string; code: string };

/**
 * The week's day rows (PLAN M5, now rendered on the agent page). Server
 * form: values prefilled from the DB; rows submitted with 0/0 delete their
 * saved entry (draft phase) UNLESS the row carries a note - Excel has days
 * with no production and only a remark ("Return from Pintu").
 *
 * Saving also posts the FINISHED BIRI those rows produced to warehouse stock
 * (net and scrap as two tagged rows), so the pickers above the table choose
 * where that biri lands. With no finished item configured the pickers are
 * hidden and only the sheet is saved.
 *
 * Responsive rather than dual-rendered: this is a FORM, so rendering a second
 * copy of the inputs for mobile would duplicate every `name`/`aria-label` and
 * submit whichever copy `formData.get()` happens to read first. Instead the
 * same `<table>` flips to a stacked card-per-day layout below `md` — thead
 * hidden, each row a block, each cell a label/value pair. One set of inputs,
 * so the Playwright selectors and the server action are untouched.
 */
export function DailyEntriesForm({
  recordId,
  returnTo,
  days,
  canEdit,
  warehouses,
  biriItems,
  labels,
}: {
  recordId: string;
  /** Where to land after saving: the agent page (or the old sheet URL). */
  returnTo: string;
  days: DayRow[];
  canEdit: boolean;
  /** Finished-biri landing spot; empty list = sheet-only saving. */
  warehouses: PickerOpt[];
  biriItems: PickerOpt[];
  labels: {
    date: string;
    net: string;
    scrap: string;
    total: string;
    note: string;
    save: string;
    warehouse: string;
    biriItem: string;
    noBiriItem: string;
  };
}) {
  const postBiri = warehouses.length > 0 && biriItems.length > 0;
  return (
    <form action={saveEntriesAction} className="overflow-x-auto px-5 py-4">
      <input type="hidden" name="recordId" value={recordId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {canEdit && postBiri ? (
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="de-wh">
              {labels.warehouse}
            </label>
            <select
              id="de-wh"
              name="warehouseId"
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="de-item">
              {labels.biriItem}
            </label>
            <select
              id="de-item"
              name="biriItemId"
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              {biriItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.code}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}
      {canEdit && !postBiri ? (
        <p className="mb-3 text-xs text-muted-foreground">{labels.noBiriItem}</p>
      ) : null}
      <table className="w-full text-sm md:min-w-[600px]">
        <thead className="hidden md:table-header-group">
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th className="py-2 pr-3">{labels.date}</th>
            <th className="py-2 pr-3 text-right">{labels.net}</th>
            <th className="py-2 pr-3 text-right">{labels.scrap}</th>
            <th className="py-2 pr-3 text-right">{labels.total}</th>
            <th className="py-2">{labels.note}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr
              key={d.iso}
              className="block border-b border-border/40 py-1.5 last:border-0 md:table-row md:border-b md:py-0"
            >
              <td className="flex items-center justify-between gap-3 py-1 text-left md:table-cell md:py-2 md:pr-3 md:text-right">
                <span className="text-xs font-medium text-muted-foreground md:hidden">
                  {labels.date}
                </span>
                <span className="whitespace-nowrap text-muted-foreground">{d.label}</span>
                <input type="hidden" name="date" value={d.iso} />
              </td>
              <td className="flex items-center justify-between gap-3 py-1 text-left md:table-cell md:py-2 md:pr-3 md:text-right">
                <span className="text-xs font-medium text-muted-foreground md:hidden">
                  {labels.net}
                </span>
                <input
                  name="net"
                  type="text"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  defaultValue={d.net ?? ""}
                  disabled={!canEdit}
                  aria-label={`${labels.net} ${d.iso}`}
                  className="h-9 w-28 shrink-0 rounded-md border border-input bg-background px-2 text-right font-mono disabled:opacity-60"
                />
              </td>
              <td className="flex items-center justify-between gap-3 py-1 text-left md:table-cell md:py-2 md:pr-3 md:text-right">
                <span className="text-xs font-medium text-muted-foreground md:hidden">
                  {labels.scrap}
                </span>
                <input
                  name="scrap"
                  type="text"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  defaultValue={d.scrap ?? ""}
                  disabled={!canEdit}
                  aria-label={`${labels.scrap} ${d.iso}`}
                  className="h-9 w-28 shrink-0 rounded-md border border-input bg-background px-2 text-right font-mono disabled:opacity-60"
                />
              </td>
              <td className="flex items-center justify-between gap-3 py-1 text-left font-mono md:table-cell md:py-2 md:text-right">
                <span className="text-xs font-medium text-muted-foreground md:hidden">
                  {labels.total}
                </span>
                {d.total !== null ? <Num value={d.total} /> : "—"}
              </td>
              <td className="flex items-center justify-between gap-3 py-1 text-left md:table-cell md:py-2">
                <span className="text-xs font-medium text-muted-foreground md:hidden">
                  {labels.note}
                </span>
                <input
                  name="note"
                  type="text"
                  defaultValue={d.note ?? ""}
                  disabled={!canEdit}
                  aria-label={`${labels.note} ${d.iso}`}
                  placeholder="—"
                  className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60 md:min-w-40"
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit ? (
        <div className="mt-3 flex justify-end">
          <button
            type="submit"
            className="h-10 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            {labels.save}
          </button>
        </div>
      ) : null}
    </form>
  );
}
