import type { ReactNode } from "react";

import { cn } from "cn";

/**
 * Mobile-only row card: the `<md` counterpart of a table row.
 *
 * Tables stay as tables from `md` up (their markup is untouched, so desktop
 * rendering and the desktop Playwright project are unaffected); below `md`
 * the table is hidden and each row renders as one of these instead of
 * scrolling a 13-column grid sideways on a phone.
 *
 * Field labels come from the same `t("col…")` keys as the table headers, so
 * the two renderings can never drift apart in wording.
 */
type MobileCardField = {
  /** Reuse the column header key's resolved text. */
  label: string;
  value: ReactNode;
  /** Span both columns — long notes, addresses, audit detail. */
  full?: boolean;
};

type MobileCardProps = {
  /** Primary line: item name, user, date. */
  title: ReactNode;
  /** Secondary line: code, warehouse, phone. */
  meta?: ReactNode;
  /** Status badge, top-right. */
  badge?: ReactNode;
  fields: MobileCardField[];
  /** Buttons/links under the fields. */
  actions?: ReactNode;
  className?: string;
};

function MobileCard({ title, meta, badge, fields, actions, className }: MobileCardProps) {
  return (
    <li className={cn("rounded-xl border border-border bg-card p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold leading-5">{title}</div>
          {meta ? (
            <div className="mt-0.5 text-xs text-muted-foreground">{meta}</div>
          ) : null}
        </div>
        {badge ? <div className="shrink-0">{badge}</div> : null}
      </div>

      {fields.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
          {fields.map((field) => (
            <div key={field.label} className={cn("min-w-0", field.full && "col-span-2")}>
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="break-words text-sm font-medium">{field.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {actions ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
          {actions}
        </div>
      ) : null}
    </li>
  );
}

export type { MobileCardField, MobileCardProps };
export { MobileCard };
