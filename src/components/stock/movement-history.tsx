import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { PAGE_SIZE } from "@/lib/paginate";

import type { listMovements } from "@/server/stock/movements";

type MovementRow = Awaited<ReturnType<typeof listMovements>>[number];

/**
 * The stock menus' movement history: one table from `md` up and a card per
 * row below it, plus the pager - shared by Agent Biri's receive history and
 * both menus' ledgers so the three renderings can never drift apart.
 *
 * `to_packaging` (an OUT) is the only destructive badge; every other kind
 * renders neutral. The caller passes resolved labels, so this stays free of
 * translation calls and e2e can pin either rendering.
 */
export function MovementHistory({
  rows,
  total,
  page,
  params,
  pageKey,
  kindLabels,
  labels,
}: {
  rows: MovementRow[];
  total: number;
  page: number;
  /** The page's full search params - Pagination re-emits all but `pageKey`. */
  params: Record<string, string | string[] | undefined>;
  pageKey: string;
  /** Resolved kind names: biri_received / to_packaging / from_packaging ... */
  kindLabels: Record<string, string>;
  labels: {
    when: string;
    type: string;
    item: string;
    warehouse: string;
    qty: string;
    note: string;
    by: string;
    empty: string;
  };
}) {
  const kindOf = (kind: string) => kindLabels[kind] ?? kind;
  const badge = (kind: string) => (
    <Badge variant={kind === "to_packaging" ? "destructive" : "secondary"}>{kindOf(kind)}</Badge>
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
              <th className="px-4 py-3">{labels.when}</th>
              <th className="px-4 py-3">{labels.type}</th>
              <th className="px-4 py-3">{labels.item}</th>
              <th className="px-4 py-3">{labels.warehouse}</th>
              <th className="px-4 py-3 text-right">{labels.qty}</th>
              <th className="px-4 py-3">{labels.note}</th>
              <th className="px-4 py-3">{labels.by}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                  {m.displayDate.toISOString().slice(0, 10)}
                </td>
                <td className="px-4 py-2.5">{badge(m.kind)}</td>
                <td className="px-4 py-2.5">
                  <span className="font-mono text-xs text-muted-foreground">{m.stockItem.code}</span>{" "}
                  {m.stockItem.nameEn}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs">{m.warehouse.code}</td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={Number(m.quantity)} />{" "}
                  <span className="text-xs text-muted-foreground">{m.stockItem.uom.code}</span>
                </td>
                <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                  {m.note ?? "—"}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{m.enteredBy?.name ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((m) => (
          <MobileCard
            key={m.id}
            title={m.stockItem.nameEn}
            meta={<span className="font-mono">{m.stockItem.code}</span>}
            badge={badge(m.kind)}
            fields={[
              {
                label: labels.when,
                value: (
                  <span className="text-xs font-normal text-muted-foreground">
                    {m.displayDate.toISOString().slice(0, 10)}
                  </span>
                ),
              },
              {
                label: labels.warehouse,
                value: <span className="font-mono">{m.warehouse.code}</span>,
              },
              {
                label: labels.qty,
                value: (
                  <>
                    <Num value={Number(m.quantity)} />{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {m.stockItem.uom.code}
                    </span>
                  </>
                ),
              },
              { label: labels.by, value: m.enteredBy?.name ?? "—" },
              { label: labels.note, value: m.note ?? "—", full: true },
            ]}
          />
        ))}
      </ul>

      <Pagination page={page} total={total} pageSize={PAGE_SIZE} params={params} param={pageKey} />
    </div>
  );
}
