import { prisma } from "@/lib/db";

/**
 * CUMULATIVE "expected finished product" for the agent list AND the daily
 * entry form's live readout (client decisions 2026-12-21 / 2026-12-22):
 *
 *   expected = limiting(Σ provided_m ÷ consumptionPerPic_m) − Σ biri already received
 *
 * where
 *   provided_m  = Σ opening + given (+ legacy `received`) movements for that
 *                 material across ALL of the agent's records - the same
 *                 definition the register footer uses, so the two can never
 *                 disagree;
 *   received    = Σ daily-entry (netQty + scrapQty) - net AND scrap (client
 *                 2026-12-23: scrap is still delivered finished product - it
 *                 lands in warehouse stock and consumed material like net,
 *                 just off-quality - so it counts here 1:1, keeping expected
 *                 consistent with the footer's (net + scrap) expense).
 *                 Scrap pays 0 everywhere money is computed: that rule lives
 *                 in `formulas.ts` (hapta = netTotal × pay_per_biri) and is
 *                 untouched by this function.
 *
 * NOT week-scoped: it walks every record/movement/entry the agent has, keyed
 * on nothing but the rows themselves, so the date-wise entry work (another
 * session) slots straight in without changing this function. A negative
 * result means more biri came back than the material handed out can account
 * for - shown in red.
 */

const QTY = (v: number) => Math.round(v * 1000) / 1000;

export type ExpectedRow = { stockItemId: string; provided: number; rate: number };

/**
 * LIMITING material: min(provided_m ÷ consumptionPerPic_m) over the materials
 * actually provided (>0) - the material that runs out first sets the estimate.
 * Pure, so both the cumulative column above and any per-week read share the
 * one rule and can never disagree.
 */
export function limitingExpected(rows: { provided: number; rate: number }[]): number {
  const candidates = rows
    .filter((r) => r.provided > 0 && r.rate > 0)
    .map((r) => r.provided / r.rate);
  if (candidates.length === 0) return 0;
  return QTY(Math.min(...candidates));
}

/**
 * Pure core: `null` when the agent has no data at all (nothing given, nothing
 * received) - the list renders that as "—". Otherwise the raw difference,
 * unclamped, so over-delivery stays visible.
 */
export function expectedBiriFromTotals(rows: ExpectedRow[], receivedBiri: number): number | null {
  const hasData = rows.some((r) => r.provided > 0) || receivedBiri > 0;
  if (!hasData) return null;
  return QTY(limitingExpected(rows) - receivedBiri);
}

/** Movement kinds that count as material handed to the agent (footer parity). */
const PROVIDED_KINDS = new Set(["opening", "given", "received"]);

type AgentTotals = { provided: Map<string, number>; received: number };

/**
 * One pass over the whole list page: rates (per-agent material lists, with
 * the same "no list configured yet -> every active raw with a rate" fallback
 * as `footerMaterials`) plus movements/daily entries, in three bulk queries.
 * Returns `agentId -> expected finished product | null`.
 */
export async function expectedBiriForAgents(
  agentIds: string[],
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  if (agentIds.length === 0) return out;

  const [assigned, records, fallbackRaws] = await Promise.all([
    prisma.agentMaterial.findMany({
      where: { agentId: { in: agentIds }, isActive: true },
      select: {
        agentId: true,
        stockItemId: true,
        stockItem: { select: { isActive: true, consumptionPerPic: true } },
      },
    }),
    prisma.weeklyRecord.findMany({
      where: { agentId: { in: agentIds } },
      select: {
        agentId: true,
        movements: { select: { kind: true, stockItemId: true, quantity: true } },
        dailyEntries: { select: { netQty: true, scrapQty: true } },
      },
    }),
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true, kind: "raw", consumptionPerPic: { not: null } },
      select: { id: true, consumptionPerPic: true },
    }),
  ]);

  // Per-agent rate table: assigned materials first, fallback for agents with
  // no list yet (exactly footerMaterials' behaviour, fetched once).
  const fallbackRates = new Map(fallbackRaws.map((r) => [r.id, Number(r.consumptionPerPic ?? 0)]));
  const ratesByAgent = new Map<string, Map<string, number>>();
  for (const row of assigned) {
    if (!row.stockItem.isActive) continue;
    let rates = ratesByAgent.get(row.agentId);
    if (!rates) ratesByAgent.set(row.agentId, (rates = new Map()));
    rates.set(row.stockItemId, Number(row.stockItem.consumptionPerPic ?? 0));
  }

  const totals = new Map<string, AgentTotals>(
    agentIds.map((id) => [id, { provided: new Map(), received: 0 }]),
  );

  for (const record of records) {
    const t = totals.get(record.agentId);
    if (!t) continue;
    for (const mv of record.movements) {
      if (!PROVIDED_KINDS.has(mv.kind)) continue;
      t.provided.set(mv.stockItemId, (t.provided.get(mv.stockItemId) ?? 0) + Number(mv.quantity));
    }
    // Scrap counts too (1:1): it consumed material and came back, only the
    // money side of it (hapta/DUE) stays net-only in formulas.ts.
    for (const entry of record.dailyEntries) {
      t.received += Number(entry.netQty) + Number(entry.scrapQty);
    }
  }

  for (const [agentId, t] of totals) {
    const rates = ratesByAgent.get(agentId) ?? fallbackRates;
    // Only rate-bearing materials count (a material handed out and later
    // unassigned drops out here, exactly as it does in the footer).
    const rows: ExpectedRow[] = [...rates].map(([stockItemId, rate]) => ({
      stockItemId,
      rate,
      provided: t.provided.get(stockItemId) ?? 0,
    }));
    out.set(agentId, expectedBiriFromTotals(rows, t.received));
  }
  return out;
}
