import { addPaymentAction } from "@/app/[locale]/(app)/registers/actions";

const KINDS = [
  { value: "pre_adv", key: "kindPreAdv" },
  { value: "advance", key: "kindAdvance" },
  { value: "payment", key: "kindPayment" },
  { value: "a_c_pay", key: "kindAcPay" },
] as const;

export function AddPaymentForm({
  recordId,
  returnTo,
  labels,
}: {
  recordId: string;
  /** Where to land after saving: the agent page (or the old sheet URL). */
  returnTo: string;
  labels: {
    kind: string;
    amount: string;
    when: string;
    add: string;
    kinds: Record<string, string>;
  };
}) {
  return (
    <form
      action={addPaymentAction}
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background p-3"
    >
      <input type="hidden" name="recordId" value={recordId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="pay-kind">
          {labels.kind}
        </label>
        <select
          id="pay-kind"
          name="kind"
          defaultValue="payment"
          className="h-10 rounded-md border border-input bg-background px-2 text-sm"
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
          type="text" inputMode="decimal"
          min={0}
          step="any"
          required
          className="h-10 w-36 rounded-md border border-input bg-background px-2 font-mono"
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
          className="h-10 rounded-md border border-input bg-background px-2 text-sm"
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
