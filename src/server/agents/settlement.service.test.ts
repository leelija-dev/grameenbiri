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
  openWeekForAgent,
  saveDailyEntries,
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
 * Computed LIVE (client decision 2026-12-19): an open week settles like any
 * other, and every earlier week - open or not - folds into the shortfall
 * chain. Only the immutable AgentSettlement snapshot still needs settling.
 */

/** A fresh week that no other test touches - agent 2 has no earlier weeks. */
const W4 = { start: "2026-12-21", end: "2026-12-27" };

const admin = { userId: FIX.userId, canAssign: true };

beforeAll(seedFixtures);

beforeEach(async () => {
  // Records a test created (and their settlements) must not leak into the
  // next test - both are plain rows now that closings are gone.
  await resetRecords();
  await resetBalances();
  await prisma.agentSettlement.deleteMany({});
});

afterAll(cleanFixtures);

/** Build a record for agent 2 with known numbers (never closed - no need). */
async function knownWeek(): Promise<void> {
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

  it("computes for an OPEN record (weeks never freeze)", async () => {
    const record = await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: W4.start },
      admin,
    );
    await saveDailyEntries(record.id, [{ dateIso: W4.start, net: 500, scrap: 0 }], admin);

    const result = await computeSettlement(FIX.agentId2, W4.start);
    expect(result.actualBiri).toBe(500);
  });

  it("folds earlier OPEN weeks into the shortfall chain", async () => {
    // Week 1 (fixture record) gets a big gap and is NEVER closed; week 2
    // must still inherit it - there is no closed-only chain anymore.
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-01", net: 1000, scrap: 0 }],
      admin,
    );
    await setBalance(5000);
    await addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty: 2000 },
      admin,
    );
    // Week 2: 44 g given (expected 100) but net 500.
    await saveDailyEntries(
      FIX.recordId2,
      [{ dateIso: "2026-12-07", net: 500, scrap: 0 }],
      admin,
    );
    await addRecordMovement(
      FIX.recordId2,
      { kind: "given", stockItemId: FIX.itemId, qty: 44 },
      admin,
    );

    const result = await computeSettlement(FIX.agentId, "2026-12-07");

    // Week 1 carry: expected 4545.455 − actual 1000 = 3545.455.
    expect(result.carryInShortfall).toBeCloseTo(3545.455, 3);
    // Week 2 still HOLDS week 1's জের (2000 − 440 খরচ = 1560 g) plus the
    // 44 g just given -> provided 1604 / 0.44 = 3645.455 expected;
    // shortfall = 3545.455 + 3645.455 − 500 actual.
    expect(result.shortfall).toBeCloseTo(6690.91, 3);
  });
});

describe("computeSettlement numbers", () => {
  it("computes expected, shortfall, hapta and DUE from the week's live footer", async () => {
    await knownWeek();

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

    const result = await computeSettlement(FIX.agentId2, W4.start);
    expect(result.expectedBiri).toBeCloseTo(100, 3);
    expect(result.actualBiri).toBe(500);
    expect(result.excessBiri).toBeCloseTo(400, 3);
    expect(result.shortfall).toBe(0);
  });
});

describe("settleAgent", () => {
  it("snapshots the settlement and audits it", async () => {
    await knownWeek();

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
    await knownWeek();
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
    await knownWeek();
    await settleAgent(FIX.agentId2, W4.start, FIX.userId);

    const all = await listSettlements();
    expect(all).toHaveLength(1);
    expect(all[0].agentId).toBe(FIX.agentId2);
    expect(all[0].periodStart.toISOString().slice(0, 10)).toBe(W4.start);

    expect(await listSettlements(FIX.agentId)).toEqual([]);
    expect(await listSettlements(FIX.agentId2, 1)).toHaveLength(1);
  });
});
