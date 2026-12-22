import { Button, Input, Label } from "@/components";
import { Link } from "@/i18n/navigation";

export type FilterField =
  | { type: "date"; name: string; label: string; value?: string }
  | {
      type: "select";
      name: string;
      label: string;
      value?: string;
      options: { value: string; label: string }[];
    }
  | { type: "text"; name: string; label: string; value?: string; placeholder?: string };

/**
 * The stock menus' GET filter bar (the Raw Material ledger's, generalised):
 * every field posts into the URL, `tab` rides along so Apply stays on the
 * panel it was opened from, and the pager resets itself because page keys
 * are never part of the form. `clear` drops back to the bare tab.
 */
export function FilterBar({
  tab,
  fields,
  clearHref,
  labels,
}: {
  /** Hidden `?tab=` value; omit on a page with no tabs. */
  tab?: string;
  fields: FilterField[];
  /** The same tab with every filter dropped. */
  clearHref: string;
  labels: { all: string; apply: string; clear: string };
}) {
  const field = "h-10 rounded-md border border-input bg-background px-2 text-sm";
  return (
    <form
      method="get"
      className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4"
    >
      {tab ? <input type="hidden" name="tab" value={tab} /> : null}
      {fields.map((f) =>
        f.type === "date" ? (
          <div key={f.name} className="flex flex-col gap-1.5">
            <Label htmlFor={`fb-${f.name}`}>{f.label}</Label>
            <Input
              id={`fb-${f.name}`}
              name={f.name}
              type="date"
              defaultValue={f.value ?? ""}
              className={field}
            />
          </div>
        ) : f.type === "select" ? (
          <div key={f.name} className="flex flex-col gap-1.5">
            <Label htmlFor={`fb-${f.name}`}>{f.label}</Label>
            <select id={`fb-${f.name}`} name={f.name} defaultValue={f.value ?? ""} className={field}>
              <option value="">{labels.all}</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div key={f.name} className="flex min-w-52 flex-col gap-1.5">
            <Label htmlFor={`fb-${f.name}`}>{f.label}</Label>
            <Input
              id={`fb-${f.name}`}
              name={f.name}
              defaultValue={f.value ?? ""}
              placeholder={f.placeholder}
              autoComplete="off"
              className={field}
            />
          </div>
        ),
      )}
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
