import { deleteEntryAction } from "@/app/[locale]/(app)/agents/actions";
import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { Link } from "@/i18n/navigation";
import { PAGE_SIZE } from "@/lib/paginate";
import type { EntryHistoryRow } from "@/server/registers/history";

/**
 * The daily-entry history (client request 2026-12-21): every day this agent
 * was ever entered, newest first, one page at a time - a table from `md` up
 * and a card per row below it (the /payments pattern). Edit is a plain link
 * that prefills the top form (`?edit=`), Delete posts the reversal directly;
 * both stay hidden without `register.entry`.
 */
export function EntriesHistory({
  rows,
  total,
  page,
  params,
  pageKey,
  canEdit,
  agentId,
  returnTo,
  labels,
}: {
  rows: EntryHistoryRow[];
  total: number;
  page: number;
  /** The page's full search params - Pagination re-emits all but `pageKey`. */
  params: Record<string, string | string[] | undefined>;
  pageKey: string;
  canEdit: boolean;
  agentId: string;
  /** Current tab + filters (never `edit`): cancel target, edit-link base. */
  returnTo: string;
  labels: {
    date: string;
    sheet: string;
    net: string;
    scrap: string;
    total: string;
    note: string;
    actions: string;
    empty: string;
    edit: string;
    delete: string;
  };
}) {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const editHref = (id: string) =>
    `${returnTo}${returnTo.includes("?") ? "&" : "?"}edit=${id}`;

  const actions = (id: string) =>
    canEdit ? (
      <>
        <Link
          href={editHref(id)}
          className="inline-flex h-8 items-center rounded-md border border-border px-2.5 text-xs hover:border-primary/50"
        >
          {labels.edit}
        </Link>
        <form action={deleteEntryAction}>
          <input type="hidden" name="entryId" value={id} />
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
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{labels.date}</th>
              <th className="px-4 py-3">{labels.sheet}</th>
              <th className="px-4 py-3 text-right">{labels.net}</th>
              <th className="px-4 py-3 text-right">{labels.scrap}</th>
              <th className="px-4 py-3 text-right">{labels.total}</th>
              <th className="px-4 py-3">{labels.note}</th>
              <th className="px-4 py-3 text-right">{labels.actions}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5 font-mono">{day(r.entryDate)}</td>
                <td className="px-4 py-2.5">
                  <Badge variant="outline">Sl. {r.recordCode}</Badge>
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={r.net} />
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={r.scrap} />
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={r.total} />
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
            title={<span className="font-mono">{day(r.entryDate)}</span>}
            meta={<>Sl. {r.recordCode}</>}
            fields={[
              { label: labels.net, value: <Num value={r.net} /> },
              { label: labels.scrap, value: <Num value={r.scrap} /> },
              { label: labels.total, value: <Num value={r.total} /> },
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
