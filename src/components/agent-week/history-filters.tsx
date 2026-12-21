import { Button, Input, Label } from "@/components";
import { Link } from "@/i18n/navigation";

type KindOption = { value: string; label: string };

/**
 * The date-range + search bar above each history list (client request
 * 2026-12-21: "the filter range or all"). A plain GET form - applying
 * rebuilds the URL and resets that tab's pager (which lives in its own param,
 * never in this form), `Clear` drops back to the tab with no filters at all.
 *
 * The active tab rides along as a hidden field so a filtered search stays on
 * the tab it was made on; `kind` is carried outside the Payments tab too, so
 * switching tabs and coming back does not silently drop it.
 */
export function HistoryFilters({
  tab,
  values,
  kindOptions,
  clearHref,
  labels,
}: {
  tab: string;
  values: { from?: string; to?: string; q?: string; kind?: string };
  /** Payments only: renders the payment-kind select. */
  kindOptions?: KindOption[];
  /** The same tab with every filter dropped. */
  clearHref: string;
  labels: {
    from: string;
    to: string;
    search: string;
    placeholder: string;
    kind: string;
    all: string;
    apply: string;
    clear: string;
  };
}) {
  const field = "h-10 rounded-md border border-input bg-background px-2 text-sm";
  return (
    <form
      method="get"
      className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4"
    >
      {tab !== "entries" ? <input type="hidden" name="tab" value={tab} /> : null}
      {!kindOptions && values.kind ? (
        <input type="hidden" name="kind" value={values.kind} />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="hf-from">{labels.from}</Label>
        <Input id="hf-from" name="from" type="date" defaultValue={values.from ?? ""} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="hf-to">{labels.to}</Label>
        <Input id="hf-to" name="to" type="date" defaultValue={values.to ?? ""} className={field} />
      </div>
      <div className="flex min-w-52 flex-col gap-1.5">
        <Label htmlFor="hf-q">{labels.search}</Label>
        <Input
          id="hf-q"
          name="q"
          defaultValue={values.q ?? ""}
          placeholder={labels.placeholder}
          autoComplete="off"
          className={field}
        />
      </div>

      {kindOptions ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="hf-kind">{labels.kind}</Label>
          <select id="hf-kind" name="kind" defaultValue={values.kind ?? ""} className={field}>
            <option value="">{labels.all}</option>
            {kindOptions.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <Button type="submit">{labels.apply}</Button>
        <Link
          href={clearHref}
          className="rounded-md border border-border px-3 py-2 text-sm font-medium hover:border-primary/50"
        >
          {labels.clear}
        </Link>
      </div>
    </form>
  );
}
