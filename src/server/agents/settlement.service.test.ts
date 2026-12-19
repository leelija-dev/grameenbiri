import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  SettlementError,
  computeSettlement,
  listSettlements,
  settleAgent,
} from "@/server/agents/settlement";
import {
  addRecordMovement,
  closeRecord,
  openWeekForAgent,
  saveDailyEntries,
  saveRecordFinal,
} from "@/server/registers/records";

import {
  FIX,
  cleanFixtures,
  resetBalances,
  resetRecords,
  seedFixtures,
  setBalance,
} from "../../../test/service-fixtures";

/**
 * Service tests for agent settlement (PLAN §5.4 / M6) - the numbers the client
 * checks against their spreadsheet:
 *
 *   expected = limiting material (provided / rate)
 *   shortfall carries across weeks; excess means the admin owes material
 *   hapta  = net x pay_per_biri
 *   DUE    = prevDue + totalPay - hapta
 *
 * A settlement can only be computed from a CLOSED record, and every earlier
 * week for that agent must be closed too (an open earlier week means its
 * numbers are not final).
 */

/** A fresh week that no other test touches - agent 2 has no earlier weeks. */
const W4 = { start: "2026-12-21", end: "2026-12-27" };

const admin = { userId: FIX.userId, canAssign: true };

beforeAll(seedFixtures);

beforeEach(async () => {
  // Records a test created (and their settlements) must not leak into the
  // next test - both are deletable, unlike weekly_closing.
  await resetRecords();
  await resetBalances();
  await prisma.agentSettlement.deleteMany({});
});

afterAll(cleanFixtures);

/** Build a closed record for agent 2 with known numbers. */
async function closedWeek(): Promise<void> {
  const record = await openWeekForAgent(
    { agentId: FIX.agentId2, weekStartIso: W4.start },
    admin,
  );
  await saveDailyEntries(record.id, [{ dateIso: W4.start, net: 1000, scrap: 100 }], admin);
  // 2000 g provided at rate 0.44 g/biri -> expected 4545.455 biri.
  await setBalance(5000);
  await addRecordMovement(
    record.id,
    { kind: "given", stockItemId: FIX.itemId, qty: 2000 },
    admin,
  );
  await saveRecordFinal(record.id, admin);
  await closeRecord(record.id, admin);
}

describe("computeSettlement validation", () => {
  it("rejects an unknown agent", async () => {
    await expect(computeSettlement("ghost", W4.start)).rejects.toBeInstanceOf(SettlementError);
    await expect(computeSettlement("ghost", W4.start)).rejects.toMatchObject({ code: "missing" });
  });

  it("rejects a week with no record", async () => {
    await expect(computeSettlement(FIX.agentId2, "2030-01-07")).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("rejects an open record", async () => {
    await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: W4.start },
      admin,
    );
    await expect(computeSettlement(FIX.agentId2, W4.start)).rejects.toMatchObject({
      code: "not_closed",
    });
  });

  it("refuses to settle while an EARLIER week is still open", async () => {
    // Close week 2 while week 1 is still a draft: week 2's own numbers are
    // final, but the carry chain through week 1 is not.
    await saveDailyEntries(
      FIX.recordId2,
      [{ dateIso: "2026-12-07", net: 1000, scrap: 100 }],
      admin,
    );
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    await expect(computeSettlement(FIX.agentId, "2026-12-07")).rejects.toMatchObject({
      code: "earlier_open",
    });
  });
});

describe("computeSettlement numbers", () => {
  it("computes expected, shortfall, hapta and DUE from the closed record", async () => {
    await closedWeek();

    const result = await computeSettlement(FIX.agentId2, W4.start);

    expect(result.weekStart).toBe(W4.start);
    expect(result.weekEnd).toBe(W4.end);
    expect(result.alreadySettled).toBe(false);

    // Limiting material: 2000 g / 0.44 g per biri.
    expect(result.expectedBiri).toBeCloseTo(4545.455, 3);
    expect(result.actualBiri).toBe(1000); // net total
    expect(result.scrapBiri).toBe(100);
    expect(result.sentQty).toBe(2000); // sum of provided material
    expect(result.rate).toBe(0.18); // agent 2's pay_per_biri

    // Nothing carried in, so the whole gap is this week's shortfall.
    expect(result.carryInShortfall).toBe(0);
    expect(result.shortfall).toBeCloseTo(3545.455, 3);
    expect(result.carryOutShortfall).toBe(result.shortfall);

    // Actual is below expected, so there is no excess for the admin to owe.
    expect(result.excessBiri).toBe(0);

    // hapta = net x pay_per_biri = 1000 x 0.18
    expect(result.hapta).toBeCloseTo(180, 3);
    // DUE = prevDue(0) + totalPay(0) - hapta(180)
    expect(result.dues).toBeCloseTo(-180, 3);

    expect(result.materials).toHaveLength(1);
    expect(result.materials[0].code).toBe(FIX.itemCode);
    expect(result.materials[0].provided).toBe(2000);
    expect(result.materials[0].rate).toBe(0.44);
  });

  it("reports excess when the agent produced more than expected", async () => {
    const record = await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: W4.start },
      admin,
    );
    // 44 g provided -> expected 100 biri, but net is 500 -> excess 400.
    await saveDailyEntries(record.id, [{ dateIso: W4.start, net: 500, scrap: 0 }], admin);
    await setBalance(1000);
    await addRecordMovement(record.id, { kind: "given", stockItemId: FIX.itemId, qty: 44 }, admin);
    await saveRecordFinal(record.id, admin);
    await closeRecord(record.id, admin);

    const result = await computeSettlement(FIX.agentId2, W4.start);
    expect(result.expectedBiri).toBeCloseTo(100, 3);
    expect(result.actualBiri).toBe(500);
    expect(result.excessBiri).toBeCloseTo(400, 3);
    expect(result.shortfall).toBe(0);
  });
});

describe("settleAgent", () => {
  it("snapshots the settlement and audits it", async () => {
    await closedWeek();

    const result = await settleAgent(FIX.agentId2, W4.start, FIX.userId);
    expect(result.alreadySettled).toBe(false);

    const row = await prisma.agentSettlement.findFirst({
      where: { agentId: FIX.agentId2, periodStart: new Date(W4.start) },
    });
    expect(row).not.toBeNull();
    expect(Number(row!.expectedBiri)).toBeCloseTo(4545.455, 3);
    expect(Number(row!.actualBiri)).toBe(1000);
    expect(Number(row!.lossQty)).toBeCloseTo(3545.455, 3);
    expect(Number(row!.amount)).toBeCloseTo(180, 3); // hapta is stored as amount
    expect(row!.snapshot).toHaveProperty("length", 1);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "agent_settled", entityId: FIX.agentId2 },
      orderBy: { createdAt: "desc" },
    });
    const after = audit?.after as { expected: number; actual: number; shortfall: number };
    expect(after.actual).toBe(1000);
    expect(after.expected).toBeCloseTo(4545.455, 3);
    expect(after.shortfall).toBeCloseTo(3545.455, 3);
  });

  it("refuses to settle the same week twice", async () => {
    await closedWeek();
    await settleAgent(FIX.agentId2, W4.start, FIX.userId);

    await expect(settleAgent(FIX.agentId2, W4.start, FIX.userId)).rejects.toMatchObject({
      code: "exists",
    });

    const computed = await computeSettlement(FIX.agentId2, W4.start);
    expect(computed.alreadySettled).toBe(true);
  });
});

describe("listSettlements", () => {
  it("filters by agent and honours take", async () => {
    await closedWeek();
    await settleAgent(FIX.agentId2, W4.start, FIX.userId);

    const all = await listSettlements();
    expect(all).toHaveLength(1);
    expect(all[0].agentId).toBe(FIX.agentId2);
    expect(all[0].periodStart.toISOString().slice(0, 10)).toBe(W4.start);

    expect(await listSettlements(FIX.agentId)).toEqual([]);
    expect(await listSettlements(FIX.agentId2, 1)).toHaveLength(1);
  });
});
