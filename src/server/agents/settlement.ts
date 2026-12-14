import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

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
 * Only CLOSED register weeks can be settled (numbers are final there).
 * The shortfall chain walks the agent's earlier closed weeks in order.
 */

export class SettlementError extends Error {
  constructor(public code: "missing" | "not_closed" | "earlier_open" | "exists") {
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

async function materialRowsForRecord(
  recordId: string,
): Promise<MaterialExpected[]> {
  const rows = await prisma.recordMaterial.findMany({
    where: { weeklyRecordId: recordId },
    include: { stockItem: { select: { code: true } } },
  });
  return rows.map((r) => {
    const provided = Number(r.provided);
    const rate = Number(r.rateUsed);
    return {
      stockItemId: r.stockItemId,
      code: r.stockItem.code,
      provided,
      rate,
      expected: rate > 0 && provided > 0 ? QTY(provided / rate) : 0,
    };
  });
}

/**
 * Compute the settlement for (agent, weekStart). Reads the register's CLOSED
 * record for the week plus the agent's earlier closed weeks for the carry.
 */
export async function computeSettlement(agentId: string, weekStartIso: string): Promise<SettlementResult> {
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, deletedAt: null },
    select: { id: true, payPerBiri: true },
  });
  if (!agent) throw new SettlementError("missing");

  const weekStart = new Date(weekStartIso);
  const record = await prisma.weeklyRecord.findFirst({
    where: { agentId, weekStart },
    include: {
      closings: { orderBy: { computedAt: "desc" }, take: 1 },
    },
  });
  if (!record) throw new SettlementError("missing");
  if (record.status !== "closed" || record.closings.length === 0) {
    throw new SettlementError("not_closed");
  }
  const closing = record.closings[0];

  // Shortfall carry chain: the agent's EARLIER closed weeks, oldest first.
  const earlier = await prisma.weeklyRecord.findMany({
    where: { agentId, weekStart: { lt: weekStart }, status: "closed" },
    orderBy: { weekStart: "asc" },
    select: { id: true, weekStart: true, weekEnd: true },
  });
  // Any open earlier record breaks the chain (numbers not final there).
  const openEarlier = await prisma.weeklyRecord.findFirst({
    where: { agentId, weekStart: { lt: weekStart }, status: { not: "closed" } },
    select: { id: true },
  });
  if (openEarlier) throw new SettlementError("earlier_open");

  let carry = 0;
  for (const rec of earlier) {
    const cl = await prisma.weeklyClosing.findFirst({
      where: { weeklyRecordId: rec.id },
      orderBy: { computedAt: "desc" },
      select: { id: true, netTotal: true },
    });
    if (!cl) continue;
    const rows = await materialRowsForRecord(rec.id);
    const expected = limitingExpected(rows);
    const actual = Number(cl.netTotal);
    carry = Math.max(0, carry + expected - actual);
  }
  const carryIn = QTY(carry);

  // Current week.
  const currentRows = await materialRowsForRecord(record.id);
  const expected = limitingExpected(currentRows);
  const actual = Number(closing.netTotal);
  const scrap = Number(closing.scrapTotal);
  const rate = Number(agent.payPerBiri);

  const shortfall = QTY(Math.max(0, carryIn + expected - actual));
  const excess = expected > 0 ? QTY(Math.max(0, actual - (carryIn + expected))) : 0;

  const existing = await prisma.agentSettlement.findFirst({
    where: { agentId, periodStart: weekStart },
    select: { id: true },
  });

  return {
    agentId,
    weekStart: weekStart.toISOString().slice(0, 10),
    weekEnd: record.weekEnd.toISOString().slice(0, 10),
    recordId: record.id,
    expectedBiri: expected,
    actualBiri: actual,
    scrapBiri: scrap,
    carryInShortfall: carryIn,
    shortfall,
    carryOutShortfall: shortfall,
    excessBiri: excess,
    hapta: Number(closing.haptaEarned),
    dues: Number(closing.due),
    sentQty: QTY(currentRows.reduce((a, r) => a + r.provided, 0)),
    rate,
    materials: currentRows,
    alreadySettled: existing !== null,
  };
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
