import { Num } from "@/components/num";

import type { BalanceRow } from "@/server/stock/movements";

/**
 * The item × warehouse balances card (Agent Biri and Packaged Product both
 * pin it as their default tab). Heading is passed in so each menu keeps its
 * own title while the rows below stay byte-identical.
 */
export function BalanceCard({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: BalanceRow[];
  empty: string;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4">
        <h2 className="font-semibold">{title}</h2>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border/50">
          {rows.map((r) => (
            <li
              key={`${r.stockItemId}>${r.warehouseId}`}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
            >
              <span>
                <span className="font-mono text-xs text-muted-foreground">{r.itemCode}</span>{" "}
                <span className="font-medium">{r.itemNameEn}</span>{" "}
                <span className="text-xs text-muted-foreground">· {r.warehouseCode}</span>
              </span>
              <span className="font-mono">
                <Num value={r.quantity} />{" "}
                <span className="text-xs text-muted-foreground">{r.uomCode}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
