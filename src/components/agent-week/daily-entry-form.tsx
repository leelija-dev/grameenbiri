import { deleteEntryAction, saveEntriesAction } from "@/app/[locale]/(app)/agents/actions";
import { Link } from "@/i18n/navigation";

type PickerOpt = { id: string; code: string };

export type EditEntry = {
  entryId: string;
  dateIso: string;
  net: number;
  scrap: number;
  note: string | null;
  /** Where this entry's finished biri already landed - the edit preselect. */
  warehouseId: string | null;
  biriItemId: string | null;
};

/**
 * ONE day's production (client request 2026-12-21): the week's 7-row grid is
 * gone, this form saves a single date at a time and the history list below
 * shows everything else. `edit` prefills it from a history row (the URL's
 * `?edit=`), which adds Delete + Cancel next to Save.
 *
 * The date field stays ENABLED while editing: a wrong day is corrected by
 * moving the row to its right week (the service does that atomically), while
 * net/scrap/note simply upsert. Saving also posts the FINISHED BIRI the day
 * produced (net and scrap as two tagged rows) through the pickers below -
 * with no finished item configured the pickers hide and only the sheet is
 * saved (hint in the UI).
 *
 * Responsive rather than dual-rendered (same reasoning as the old grid): one
 * set of inputs, so no duplicate `name`/`id` and one submit target.
 */
export function DailyEntryForm({
  agentId,
  returnTo,
  edit,
  canEdit,
  warehouses,
  biriItems,
  labels,
}: {
  agentId: string;
  /** Where to land after saving: the agent page's tab + filters, no `edit`. */
  returnTo: string;
  /** The history row being edited, or null for a fresh day. */
  edit: EditEntry | null;
  canEdit: boolean;
  /** Finished-biri landing spot; empty list = sheet-only saving. */
  warehouses: PickerOpt[];
  biriItems: PickerOpt[];
  labels: {
    date: string;
    net: string;
    scrap: string;
    note: string;
    save: string;
    saveEntry: string;
    delete: string;
    cancel: string;
    warehouse: string;
    biriItem: string;
    noBiriItem: string;
  };
}) {
  const postBiri = warehouses.length > 0 && biriItems.length > 0;
  const field = "h-10 rounded-md border border-input bg-background px-2 text-sm";
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="flex flex-col gap-3 px-5 py-4">
      <form
        action={saveEntriesAction}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background p-3"
      >
        <input type="hidden" name="agentId" value={agentId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        {edit ? <input type="hidden" name="entryId" value={edit.entryId} /> : null}

        <div className="flex flex-col gap-1.5">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="de-date"
          >
            {labels.date}
          </label>
          <input
            // Remount when the edit target changes: React does NOT re-apply a
            // new defaultValue to an existing uncontrolled input, and Chrome
            // never re-parses type=date's value attribute - the field silently
            // kept "today" after a client-side ?edit= navigation, so saving
            // re-dated the entry (e2e/02-register history-edit). A new key
            // makes React build a fresh node from the server-rendered value.
            key={edit ? `edit-${edit.entryId}` : "new"}
            id="de-date"
            name="date"
            type="date"
            required
            defaultValue={edit?.dateIso ?? today}
            disabled={!canEdit}
            aria-label={labels.date}
            className={field}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="de-net"
          >
            {labels.net}
          </label>
          <input
            id="de-net"
            name="net"
            type="text"
            inputMode="decimal"
            min={0}
            step="any"
            defaultValue={edit ? String(edit.net) : ""}
            disabled={!canEdit}
            aria-label={labels.net}
            className={`${field} w-32 font-mono`}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="de-scrap"
          >
            {labels.scrap}
          </label>
          <input
            id="de-scrap"
            name="scrap"
            type="text"
            inputMode="decimal"
            min={0}
            step="any"
            defaultValue={edit ? String(edit.scrap) : ""}
            disabled={!canEdit}
            aria-label={labels.scrap}
            className={`${field} w-32 font-mono`}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="de-note"
          >
            {labels.note}
          </label>
          <input
            id="de-note"
            name="note"
            type="text"
            defaultValue={edit?.note ?? ""}
            disabled={!canEdit}
            aria-label={labels.note}
            placeholder="—"
            autoComplete="off"
            className={`${field} w-56`}
          />
        </div>

        {postBiri ? (
          <>
            <div className="flex flex-col gap-1.5">
              <label
                className="text-xs font-medium text-muted-foreground"
                htmlFor="de-wh"
              >
                {labels.warehouse}
              </label>
              <select
                id="de-wh"
                name="warehouseId"
                disabled={!canEdit}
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
              <label
                className="text-xs font-medium text-muted-foreground"
                htmlFor="de-item"
              >
                {labels.biriItem}
              </label>
              <select
                id="de-item"
                name="biriItemId"
                disabled={!canEdit}
                defaultValue={edit?.biriItemId ?? undefined}
                className={field}
              >
                {biriItems.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.code}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : null}

        {!postBiri && canEdit ? (
          <p className="w-full text-xs text-muted-foreground">{labels.noBiriItem}</p>
        ) : null}

        {canEdit ? (
          <button
            type="submit"
            className="h-10 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            {edit ? labels.save : labels.saveEntry}
          </button>
        ) : null}
      </form>

      {/* Delete is its own form: a form cannot nest, and both buttons must
          post independently of the save above. */}
      {edit && canEdit ? (
        <form action={deleteEntryAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="entryId" value={edit.entryId} />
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
