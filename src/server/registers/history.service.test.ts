import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  listAgentEntries,
  listAgentMovements,
  listAgentPayments,
} from "@/server/registers/history";
import {
  addRecordMovement,
  addRecordPayment,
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
 * Service tests for the agent page's history lists (client request
 * 2026-12-21): the whole past, newest first, "the filter range or all" -
 * range, free text, paging, and the agent scoping that keeps one agent's
 * rows out of another's page.
 */

const admin = { userId: FIX.userId, canAssign: true };

beforeAll(seedFixtures);
beforeEach(async () => {
  await resetRecords();
  await resetBalances();
});
afterAll(cleanFixtures);

const iso = (d: Date) => d.toISOString().slice(0, 10);

describe("listAgentEntries", () => {
  it("lists the whole history newest first, with the sheet's Sl. No.", async () => {
    await saveDailyEntries(
      FIX.recordId,
      [
        { dateIso: "2026-12-01", net: 10, scrap: 1 },
        { dateIso: "2026-12-03", net: 20, scrap: 2 },
      ],
      admin,
    );
    await saveDailyEntries(FIX.recordId2, [{ dateIso: "2026-12-10", net: 30, scrap: 3 }], admin);

    const { rows, total } = await listAgentEntries(FIX.agentId);

    expect(total).toBe(3);
    expect(rows.map((r) => iso(r.entryDate))).toEqual([
      "2026-12-10",
      "2026-12-03",
      "2026-12-01",
    ]);
    expect(rows[0]).toMatchObject({ net: 30, scrap: 3, total: 33, recordCode: "1" });
    expect(rows[0].note).toBeNull();
  });

  it("narrows to an inclusive date range", async () => {
    await saveDailyEntries(
      FIX.recordId,
      [
        { dateIso: "2026-12-01", net: 1, scrap: 0 },
        { dateIso: "2026-12-03", net: 2, scrap: 0 },
      ],
      admin,
    );
    await saveDailyEntries(FIX.recordId2, [{ dateIso: "2026-12-10", net: 4, scrap: 0 }], admin);

    const { rows, total } = await listAgentEntries(FIX.agentId, {
      from: new Date("2026-12-01"),
      to: new Date("2026-12-03"),
    });

    expect(total).toBe(2); // both ends inclusive; 12-10 is outside
    expect(rows.map((r) => iso(r.entryDate))).toEqual(["2026-12-03", "2026-12-01"]);
  });

  it("searches the note", async () => {
    await saveDailyEntries(
      FIX.recordId,
      [
        { dateIso: "2026-12-01", net: 1, scrap: 0, note: "Return from Pintu" },
        { dateIso: "2026-12-02", net: 2, scrap: 0, note: "normal day" },
      ],
      admin,
    );

    const { rows, total } = await listAgentEntries(FIX.agentId, { q: "Pintu" });

    expect(total).toBe(1);
    expect(iso(rows[0].entryDate)).toBe("2026-12-01");
  });

  it("pages with skip/take while total counts everything", async () => {
    await saveDailyEntries(
      FIX.recordId,
      [
        { dateIso: "2026-12-01", net: 1, scrap: 0 },
        { dateIso: "2026-12-02", net: 2, scrap: 0 },
        { dateIso: "2026-12-03", net: 3, scrap: 0 },
      ],
      admin,
    );

    const first = await listAgentEntries(FIX.agentId, { skip: 0, take: 2 });
    const second = await listAgentEntries(FIX.agentId, { skip: 2, take: 2 });

    expect(first.rows).toHaveLength(2);
    expect(second.rows).toHaveLength(1);
    expect(first.total).toBe(3);
    expect(second.total).toBe(3);
    // Newest-first ordering means the pages never overlap.
    expect(first.rows[1].id).not.toBe(second.rows[0].id);
    expect(iso(second.rows[0].entryDate)).toBe("2026-12-01");
  });
});

describe("listAgentMovements", () => {
  async function seedMovements(): Promise<void> {
    await setBalance(5000);
    await setBalance(100, FIX.itemId2, FIX.warehouseId); // the second item needs its own stock
    await addRecordMovement(
      FIX.recordId,
      {
        kind: "given",
        stockItemId: FIX.itemId,
        qty: 10,
        warehouseId: FIX.warehouseId,
        occurredAtIso: "2026-12-01",
        note: "morning lot",
      },
      admin,
    );
    await addRecordMovement(
      FIX.recordId,
      {
        kind: "given",
        stockItemId: FIX.itemId2,
        qty: 5,
        warehouseId: FIX.warehouseId,
        occurredAtIso: "2026-12-03",
      },
      admin,
    );
    await addRecordMovement(
      FIX.recordId2,
      {
        kind: "given",
        stockItemId: FIX.itemId,
        qty: 7,
        warehouseId: FIX.warehouseId,
        occurredAtIso: "2026-12-10",
      },
      admin,
    );
  }

  it("lists newest first with the item and the sheet", async () => {
    await seedMovements();

    const { rows, total } = await listAgentMovements(FIX.agentId);

    expect(total).toBe(3);
    expect(rows.map((r) => iso(r.occurredAt))).toEqual([
      "2026-12-10",
      "2026-12-03",
      "2026-12-01",
    ]);
    expect(rows[0].stockItem.code).toBe(FIX.itemCode);
    expect(rows[0].recordCode).toBe("1");
    expect(rows[0].kind).toBe("given");
    expect(rows[0].correctedAt).toBeNull();
  });

  it("searches the note OR the material", async () => {
    await seedMovements();

    const byNote = await listAgentMovements(FIX.agentId, { q: "morning" });
    expect(byNote.total).toBe(1);
    expect(iso(byNote.rows[0].occurredAt)).toBe("2026-12-01");

    // "SVC-RAW-2" matches only the item - no note was written on that row.
    const byItem = await listAgentMovements(FIX.agentId, { q: FIX.itemCode2 });
    expect(byItem.total).toBe(1);
    expect(byItem.rows[0].quantity).toBe(5);
  });

  it("narrows to an inclusive date range", async () => {
    await seedMovements();

    const { rows, total } = await listAgentMovements(FIX.agentId, {
      from: new Date("2026-12-01"),
      to: new Date("2026-12-03"),
    });

    expect(total).toBe(2);
    expect(rows.map((r) => iso(r.occurredAt))).toEqual(["2026-12-03", "2026-12-01"]);
  });
});

describe("listAgentPayments", () => {
  async function seedPayments(): Promise<void> {
    await addRecordPayment(
      FIX.recordId,
      { kind: "advance", amount: 100, paidOnIso: "2026-12-01", note: "shop advance" },
      admin,
    );
    await addRecordPayment(
      FIX.recordId,
      { kind: "payment", amount: 200, paidOnIso: "2026-12-03" },
      admin,
    );
    await addRecordPayment(
      FIX.recordId2,
      { kind: "advance", amount: 300, paidOnIso: "2026-12-10" },
      admin,
    );
  }

  it("lists newest first and filters by kind, note and range", async () => {
    await seedPayments();

    const all = await listAgentPayments(FIX.agentId);
    expect(all.total).toBe(3);
    expect(all.rows.map((r) => r.amount)).toEqual([300, 200, 100]);
    expect(all.rows[0].recordCode).toBe("1");

    const advances = await listAgentPayments(FIX.agentId, { kind: "advance" });
    expect(advances.total).toBe(2);

    const noted = await listAgentPayments(FIX.agentId, { q: "shop" });
    expect(noted.total).toBe(1);

    const ranged = await listAgentPayments(FIX.agentId, {
      from: new Date("2026-12-01"),
      to: new Date("2026-12-03"),
    });
    expect(ranged.total).toBe(2);
  });
});

describe("agent scoping (every list)", () => {
  it("never mixes one agent's rows into another's history", async () => {
    const rec = await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: "2026-11-30" },
      admin,
    );
    await saveDailyEntries(rec.id, [{ dateIso: "2026-12-01", net: 1, scrap: 0 }], admin);
    await setBalance(100);
    await addRecordMovement(
      rec.id,
      {
        kind: "given",
        stockItemId: FIX.itemId,
        qty: 1,
        warehouseId: FIX.warehouseId,
        occurredAtIso: "2026-12-01",
      },
      admin,
    );
    await addRecordPayment(
      rec.id,
      { kind: "payment", amount: 1, paidOnIso: "2026-12-01" },
      admin,
    );

    const [mineE, mineM, mineP] = await Promise.all([
      listAgentEntries(FIX.agentId),
      listAgentMovements(FIX.agentId),
      listAgentPayments(FIX.agentId),
    ]);
    expect(mineE.total + mineM.total + mineP.total).toBe(0);

    const [otherE, otherM, otherP] = await Promise.all([
      listAgentEntries(FIX.agentId2),
      listAgentMovements(FIX.agentId2),
      listAgentPayments(FIX.agentId2),
    ]);
    expect(otherE.total).toBe(1);
    expect(otherM.total).toBe(1);
    expect(otherP.total).toBe(1);
  });
});
