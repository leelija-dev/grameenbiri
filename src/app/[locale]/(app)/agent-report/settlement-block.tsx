import { getTranslations } from "next-intl/server";

import { Badge } from "@/components";
import { Num } from "@/components/num";
import type { SettlementResult } from "@/server/agents/settlement";

import { SettleButton } from "./settle-button";

/**
 * One week's settlement / DUE summary - the stats that used to live on the
 * agent page, now beside the sheet block they describe (client request
 * 2026-12-19: visuals live on the report). Everything comes from the live
 * footer chain, so an open week shows the same numbers a closed one would.
 *
 * Server component: no client JS beyond the Num digit formatter and the
 * settle dialog.
 */
export async function SettlementBlock({
  settlement,
  agentId,
  from,
  to,
  canSettle,
}: {
  settlement: SettlementResult;
  agentId: string;
  /** The report's own range - the settle redirect lands back on it. */
  from: string;
  to: string;
  canSettle: boolean;
}) {
  const t = await getTranslations("Agents");
  const duesNegative = settlement.dues < 0;

  return (
    <section className="rounded-2xl border border-primary/40 bg-card p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">{t("statementTitle")}</h3>
        {settlement.alreadySettled ? (
          <Badge>{t("alreadySettled")}</Badge>
        ) : canSettle ? (
          <SettleButton
            agentId={agentId}
            weekStart={settlement.weekStart}
            from={from}
            to={to}
            label={t("settle")}
          />
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t("settlementExpected")} value={<Num value={settlement.expectedBiri} />} />
        <Stat label={t("settlementActual")} value={<Num value={settlement.actualBiri} />} />
        <Stat label={t("settlementScrap")} value={<Num value={settlement.scrapBiri} />} />
        <Stat
          label={t("settlementCarryIn")}
          value={<Num value={settlement.carryInShortfall} />}
        />
        <Stat
          label={t("settlementShortfall")}
          value={<Num value={settlement.shortfall} />}
          danger={settlement.shortfall > 0}
        />
        <Stat
          label={t("settlementExcess")}
          value={<Num value={settlement.excessBiri} />}
          danger={settlement.excessBiri > 0}
        />
        <Stat label={t("settlementHapta")} value={<>₹<Num value={settlement.hapta} /></>} />
        <Stat
          label={t("settlementDues")}
          value={<>₹<Num value={settlement.dues} /></>}
          danger={duesNegative}
        />
      </div>

      {settlement.materials.length > 0 ? (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="py-2 pr-3">{t("estDetail")}</th>
              <th className="py-2 pr-3 text-right">{t("colProvided2")}</th>
              <th className="py-2 pr-3 text-right">{t("colRate")}</th>
              <th className="py-2 text-right">{t("colEstimate")}</th>
            </tr>
          </thead>
          <tbody>
            {settlement.materials.map((m) => (
              <tr key={m.stockItemId} className="border-b border-border/40 last:border-0">
                <td className="py-2 pr-3 font-mono text-xs">{m.code}</td>
                <td className="py-2 pr-3 text-right font-mono">
                  <Num value={m.provided} />
                </td>
                <td className="py-2 pr-3 text-right font-mono">{m.rate}</td>
                <td className="py-2 text-right font-mono">
                  {m.provided > 0 ? <Num value={m.expected} /> : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function Stat({ label, value, danger }: { label: string; value: React.ReactNode; danger?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-background p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-1 font-mono text-lg font-semibold ${danger ? "text-destructive" : ""}`}>
        {value}
      </div>
    </div>
  );
}
