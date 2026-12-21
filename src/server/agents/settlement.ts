import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import type { FooterResult } from "@/server/registers/formulas";
import { liveFootersForAgent, RecordError, type AgentFooterChain } from "@/server/registers/records";

/**
 * Weekly agent settlement (client rules, 2026-12-04):
 *
 *   expected biri = LIMITING material: min(provided_m / consumptionPerPic_m)
 *                   over materials actually provided (>0) - the material
 *                   that runs out first sets the estimate.
 *   actual        = standard biri produced (register net). Scrap biri pay 0
 *                   and do NOT count as delivered.
 *   carryIn       = uncovered biri owed from earlier weeks
 *   shortfall     = max(0, carryIn + expected - actual)  -> owed NEXT week
 *   excess        = max(0, actual - (carryIn + expected)) -> admin owes
 *                   material for the extra biri (only when expected > 0)
 *   হপ্তা         = actual × pay_per_biri (register hapta)
 *   DUE           = register's cumulative DUE for the week
 *
 * Computed LIVE from the footer chain (client decision 2026-12-19: weeks
 * never freeze): every week's numbers come from `liveFootersForAgent`, and
 * the shortfall chain folds ALL of the agent's earlier weeks in order -
 * there is no closed state to wait for. Settling still writes an immutable
 * AgentSettlement snapshot as the audit trail.
 */

export class SettlementError extends Error {
  constructor(public code: "missing" | "exists") {
    super(code);
    this.name = "SettlementError";
  }
}

const QTY = (v: number) => Math.round(v * 1000) / 1000;

type MaterialExpected = {
  stockItemId: string;
  code: string;
  provided: number;
  rate: number;
  expected: number;
};

/** Limiting-material estimate: min over materials actually provided. */
export function limitingExpected(rows: { provided: number; rate: number }[]): number {
  const candidates = rows
    .filter((r) => r.provided > 0 && r.rate > 0)
    .map((r) => r.provided / r.rate);
  if (candidates.length === 0) return 0;
  return QTY(Math.min(...candidates));
}

/** Shortfall/excess fold - pure, unit tested. */
export function foldShortfall(
  weeks: { expected: number; actual: number }[],
): { carryIn: number; carryOut: number } {
  let carry = 0;
  for (const w of weeks) {
    carry = Math.max(0, carry + w.expected - w.actual);
  }
  return { carryIn: 0, carryOut: QTY(carry) };
}

export type SettlementResult = {
  agentId: string;
  weekStart: string;
  weekEnd: string;
  recordId: string;
  expectedBiri: number;
  actualBiri: number;
  scrapBiri: number;
  carryInShortfall: number;
  shortfall: number;
  carryOutShortfall: number;
  excessBiri: number;
  hapta: number;
  dues: number;
  sentQty: number;
  rate: number;
  materials: MaterialExpected[];
  alreadySettled: boolean;
};

/** Estimate rows for ONE week: its footer materials + limiting estimate. */
function materialRowsForFooter(
  chain: AgentFooterChain,
  footer: FooterResult,
): MaterialExpected[] {
  return chain.materials.map((m) => {
    const f = footer.materials.find((x) => x.stockItemId === m.stockItemId);
    const provided = f ? Number(f.provided) : 0;
    const rate = f ? Number(f.rateUsed) : m.rate;
    return {
      stockItemId: m.stockItemId,
      code: m.code,
      provided,
      rate,
      expected: rate > 0 && provided > 0 ? QTY(provided / rate) : 0,
    };
  });
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Settlement for ONE week out of an already-built footer chain (no DB).
 * Pure, so the agent report can price every block of a range from a single
 * chain fetch instead of re-walking the agent's history per week.
 */
export function settlementFromChain(
  chain: AgentFooterChain,
  weekStartIso: string,
  settledWeeks: Set<string>,
): SettlementResult {
  const index = chain.rows.findIndex((r) => iso(r.weekStart) === weekStartIso);
  if (index < 0) throw new SettlementError("missing");
  const row = chain.rows[index];
  const footer = row.footer;

  // Shortfall carry: EVERY earlier week of the agent, oldest first - live.
  const { carryOut: carryIn } = foldShortfall(
    chain.rows.slice(0, index).map((r) => ({
      expected: limitingExpected(materialRowsForFooter(chain, r.footer)),
      actual: r.footer.netTotal,
    })),
  );

  const materials = materialRowsForFooter(chain, footer);
  const expected = limitingExpected(materials);
  const actual = footer.netTotal;
  const scrap = footer.scrapTotal;
  const rate = chain.agent.payPerBiri;

  const shortfall = QTY(Math.max(0, carryIn + expected - actual));
  const excess = expected > 0 ? QTY(Math.max(0, actual - (carryIn + expected))) : 0;

  return {
    agentId: chain.agent.id,
    weekStart: weekStartIso,
    weekEnd: iso(row.weekEnd),
    recordId: row.id,
    expectedBiri: expected,
    actualBiri: actual,
    scrapBiri: scrap,
    carryInShortfall: carryIn,
    shortfall,
    carryOutShortfall: shortfall,
    excessBiri: excess,
    hapta: footer.hapta,
    dues: footer.due,
    sentQty: QTY(materials.reduce((a, r) => a + r.provided, 0)),
    rate,
    materials,
    alreadySettled: settledWeeks.has(weekStartIso),
  };
}

/** Compute the settlement for (agent, weekStart) from the live chain. */
export async function computeSettlement(
  agentId: string,
  weekStartIso: string,
): Promise<SettlementResult> {
  let chain: AgentFooterChain;
  try {
    chain = await liveFootersForAgent(agentId);
  } catch (e) {
    if (e instanceof RecordError) throw new SettlementError("missing");
    throw e;
  }
  const settled = await prisma.agentSettlement.findMany({
    where: { agentId },
    select: { periodStart: true },
  });
  return settlementFromChain(
    chain,
    weekStartIso,
    new Set(settled.map((s) => iso(s.periodStart))),
  );
}

/** Snapshot the computed settlement (immutable audit row). */
export async function settleAgent(
  agentId: string,
  weekStartIso: string,
  actorId: string,
): Promise<SettlementResult> {
  const result = await computeSettlement(agentId, weekStartIso);
  if (result.alreadySettled) throw new SettlementError("exists");

  await prisma.agentSettlement.create({
    data: {
      agentId,
      periodStart: new Date(result.weekStart),
      periodEnd: new Date(result.weekEnd),
      sentQty: result.sentQty,
      returnedQty: result.actualBiri,
      lossQty: result.shortfall,
      rate: result.rate,
      amount: result.hapta,
      dues: result.dues,
      expectedBiri: result.expectedBiri,
      actualBiri: result.actualBiri,
      scrapBiri: result.scrapBiri,
      carryInShortfall: result.carryInShortfall,
      carryOutShortfall: result.carryOutShortfall,
      excessBiri: result.excessBiri,
      snapshot: JSON.parse(JSON.stringify(result.materials)) as object,
    },
  });

  await recordAudit({
    accountId: actorId,
    action: "agent_settled",
    entity: "agent_settlement",
    entityId: agentId,
    after: {
      week: result.weekStart,
      expected: result.expectedBiri,
      actual: result.actualBiri,
      shortfall: result.shortfall,
      excess: result.excessBiri,
      hapta: result.hapta,
      dues: result.dues,
    },
  });
  return result;
}

export async function listSettlements(agentId?: string, take = 26, skip = 0) {
  return prisma.agentSettlement.findMany({
    where: agentId ? { agentId } : {},
    orderBy: { periodStart: "desc" },
    take,
    skip,
    include: { agent: { select: { code: true, name: true } } },
  });
}
