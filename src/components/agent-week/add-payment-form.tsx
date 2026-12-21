import {
  addPaymentAction,
  deletePaymentAction,
  updatePaymentAction,
} from "@/app/[locale]/(app)/agents/actions";
import { Link } from "@/i18n/navigation";

const KINDS = [
  { value: "pre_adv", key: "kindPreAdv" },
  { value: "advance", key: "kindAdvance" },
  { value: "payment", key: "kindPayment" },
  { value: "a_c_pay", key: "kindAcPay" },
] as const;

export type EditPayment = {
  paymentId: string;
  kind: string;
  amount: number;
  paidOnIso: string;
  note: string | null;
};

/**
 * ONE payment per save (client request 2026-12-21), history listed below.
 * `edit` prefills from a history row (`?edit=`): everything stays editable,
 * including the date - a corrected date moves the row into its new week's
 * record on the server. Delete simply removes the row (payments never touch
 * stock).
 */
export function AddPaymentForm({
  agentId,
  returnTo,
  edit,
  labels,
}: {
  agentId: string;
  /** Where to land after saving: the agent page's tab + filters, no `edit`. */
  returnTo: string;
  /** The history row being edited, or null for a fresh payment. */
  edit: EditPayment | null;
  labels: {
    kind: string;
    amount: string;
    when: string;
    note: string;
    add: string;
    save: string;
    delete: string;
    cancel: string;
    kinds: Record<string, string>;
  };
}) {
  const today = new Date().toISOString().slice(0, 10);
  const field = "h-10 rounded-md border border-input bg-background px-2 text-sm";

  return (
    <div className="flex flex-col gap-3">
      <form
        action={edit ? updatePaymentAction : addPaymentAction}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background p-3"
      >
        <input type="hidden" name="agentId" value={agentId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        {edit ? <input type="hidden" name="paymentId" value={edit.paymentId} /> : null}

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="pay-kind">
            {labels.kind}
          </label>
          <select
            id="pay-kind"
            name="kind"
            defaultValue={edit?.kind ?? "payment"}
            className={field}
          >
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {labels.kinds[k.value] ?? k.value}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="pay-amount">
            {labels.amount}
          </label>
          <input
            id="pay-amount"
            name="amount"
            type="text"
            inputMode="decimal"
            min={0}
            step="any"
            required
            defaultValue={edit ? String(edit.amount) : ""}
            className={`${field} w-36 font-mono`}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="pay-on">
            {labels.when}
          </label>
          <input
            id="pay-on"
            name="paidOn"
            type="date"
            defaultValue={edit?.paidOnIso ?? today}
            className={field}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="pay-note">
            {labels.note}
          </label>
          <input
            id="pay-note"
            name="note"
            type="text"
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
        <form action={deletePaymentAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="paymentId" value={edit.paymentId} />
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
