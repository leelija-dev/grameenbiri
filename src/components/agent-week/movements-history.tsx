import { deleteMovementAction } from "@/app/[locale]/(app)/agents/actions";
import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { Link } from "@/i18n/navigation";
import { PAGE_SIZE } from "@/lib/paginate";
import type { MovementHistoryRow } from "@/server/registers/history";

/**
 * The raw-material-given history (client request 2026-12-21): every hand-over
 * this agent ever received, newest first, paged - table from `md` up, a card
 * per row below. Edit prefills the top form (`?edit=`, qty/note only) and
 * Delete reverses the warehouse outflow first; both need `register.entry`.
 */
export function MovementsHistory({
  rows,
  total,
  page,
  params,
  pageKey,
  canEdit,
  agentId,
  returnTo,
  kindLabels,
  labels,
}: {
  rows: MovementHistoryRow[];
  total: number;
  page: number;
  params: Record<string, string | string[] | undefined>;
  pageKey: string;
  canEdit: boolean;
  agentId: string;
  returnTo: string;
  /** Resolved kind names: opening/given/received/returned -> display text. */
  kindLabels: Record<string, string>;
  labels: {
    date: string;
    sheet: string;
    kind: string;
    item: string;
    qty: string;
    note: string;
    corrected: string;
    actions: string;
    empty: string;
    edit: string;
    delete: string;
  };
}) {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const editHref = (id: string) =>
    `${returnTo}${returnTo.includes("?") ? "&" : "?"}edit=${id}`;
  const kindOf = (kind: string) => kindLabels[kind] ?? kind;

  const actions = (id: string) =>
    canEdit ? (
      <>
        <Link
          href={editHref(id)}
          className="inline-flex h-8 items-center rounded-md border border-border px-2.5 text-xs hover:border-primary/50"
        >
          {labels.edit}
        </Link>
        <form action={deleteMovementAction}>
          <input type="hidden" name="movementId" value={id} />
          <input type="hidden" name="agentId" value={agentId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <button
            type="submit"
            className="h-8 rounded-md border border-destructive/40 px-2.5 text-xs text-destructive hover:bg-destructive/10"
          >
            {labels.delete}
          </button>
        </form>
      </>
    ) : null;

  const itemCell = (r: MovementHistoryRow) => (
    <>
      <span className="font-mono text-xs">{r.stockItem.code}</span> {r.stockItem.nameEn}
      {r.correctedAt ? (
        <Badge variant="outline" className="ml-2 text-[10px]">
          {labels.corrected}
        </Badge>
      ) : null}
    </>
  );

  if (rows.length === 0) {
    return (
      <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        {labels.empty}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{labels.date}</th>
              <th className="px-4 py-3">{labels.sheet}</th>
              <th className="px-4 py-3">{labels.kind}</th>
              <th className="px-4 py-3">{labels.item}</th>
              <th className="px-4 py-3 text-right">{labels.qty}</th>
              <th className="px-4 py-3">{labels.note}</th>
              <th className="px-4 py-3 text-right">{labels.actions}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5 font-mono">{day(r.occurredAt)}</td>
                <td className="px-4 py-2.5">
                  <Badge variant="outline">Sl. {r.recordCode}</Badge>
                </td>
                <td className="px-4 py-2.5">
                  <Badge variant="secondary">{kindOf(r.kind)}</Badge>
                </td>
                <td className="px-4 py-2.5 text-xs">{itemCell(r)}</td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={r.quantity} />
                </td>
                <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                  {r.note ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  <span className="flex items-center justify-end gap-2">{actions(r.id)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((r) => (
          <MobileCard
            key={r.id}
            title={
              <>
                <span className="font-mono text-xs">{r.stockItem.code}</span> {r.stockItem.nameEn}
              </>
            }
            meta={
              <>
                {day(r.occurredAt)} · Sl. {r.recordCode}
              </>
            }
            badge={
              <>
                <Badge variant="secondary">{kindOf(r.kind)}</Badge>
                {r.correctedAt ? (
                  <Badge variant="outline" className="ml-1 text-[10px]">
                    {labels.corrected}
                  </Badge>
                ) : null}
              </>
            }
            fields={[
              { label: labels.qty, value: <Num value={r.quantity} /> },
              { label: labels.note, value: r.note ?? "—", full: true },
            ]}
            actions={
              canEdit ? (
                <span className="flex flex-wrap items-center gap-2">{actions(r.id)}</span>
              ) : null
            }
          />
        ))}
      </ul>

      <Pagination page={page} total={total} pageSize={PAGE_SIZE} params={params} param={pageKey} />
    </div>
  );
}
