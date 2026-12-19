import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  RecordError,
  addRecordMovement,
  addRecordPayment,
  closeRecord,
  deleteRecordMovement,
  getRecordDetail,
  listWeeksForAgent,
  openWeekForAgent,
  reopenRecord,
  saveDailyEntries,
  saveRecordFinal,
  updateRecordMovement,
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
 * Service tests for weekly register records (PLAN §5.3 / M4) - the heart of
 * the client's spreadsheet.
 *
 * Lifecycle under test: draft -> final save (locked) -> close (immutable
 * snapshot) -> reopen (admin). Plus row-scoped visibility (§6.3), the Sl. No.
 * sequence and carry-forward between weeks.
 */

const admin = { userId: FIX.userId, canAssign: true };

/** Week 2 of the fixture - the record tests are allowed to CLOSE. */
const W2 = { start: "2026-12-07", end: "2026-12-13" };
/** A later week, for sequence and carry-forward tests. */
const W3 = "2026-12-14";
/** A week BEFORE the fixture record - nothing precedes it, so its opening
 *  source is always "manual" even after earlier runs closed week 2. */
const W0 = "2026-11-23";

beforeAll(seedFixtures);
beforeEach(async () => {
  await resetRecords();
  // Movements post real stock now: a balance left behind by one test would
  // let the next one hand out material it never had.
  await resetBalances();
});
afterAll(cleanFixtures);

const day = (n: number) => `2026-12-0${n}`; // inside W1

async function seedEntries(recordId: string = FIX.recordId, dateIso = day(1)): Promise<void> {
  await saveDailyEntries(recordId, [{ dateIso, net: 1000, scrap: 100 }], admin);
}

describe("openWeekForAgent (the agent page's flow)", () => {
  it("rejects an unparseable week", async () => {
    await expect(
      openWeekForAgent({ agentId: FIX.agentId, weekStartIso: "nope" }, admin),
    ).rejects.toMatchObject({ code: "bad_date" });
  });

  it("rejects an unknown agent", async () => {
    await expect(
      openWeekForAgent({ agentId: "ghost", weekStartIso: W3 }, admin),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("opens a week record with a deterministic manual opening", async () => {
    // W0 precedes every fixture record, so its opening source is deterministic
    // ("manual") regardless of what an earlier test closed.
    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W0 }, admin);

    expect(record.agentId).toBe(FIX.agentId);
    expect(record.status).toBe("open");
    expect(record.openingSource).toBe("manual");
    expect(record.recordCode).toBe("01"); // first record of that week
  });

  it("numbers records within the week rather than within a book", async () => {
    await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);
    const second = await openWeekForAgent({ agentId: FIX.agentId2, weekStartIso: W3 }, admin);

    expect(second.recordCode).toBe("02");
  });

  it("refuses a second record for the same agent + week", async () => {
    await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);
    await expect(
      openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin),
    ).rejects.toMatchObject({ code: "exists" });
  });

  it("carries forward the previous closed week's জের", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);
    expect(record.openingSource).toBe("carry");
  });

  it("writes an audit row", async () => {
    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_created", entityId: record.id },
    });
    expect(audit?.after).toMatchObject({
      recordCode: "01",
      openingSource: record.openingSource,
    });
  });

});

describe("listWeeksForAgent", () => {
  it("returns 8 calendar cells and fills the ones that have a record", async () => {
    const cells = await listWeeksForAgent(FIX.agentId);

    // The strip is built from the CALENDAR, so it works with zero records -
    // a brand new agent still sees its weeks.
    expect(cells).toHaveLength(8);

    const withRecord = cells.filter((c) => c.recordId !== null);
    // The two fixture records (week 1 and week 2) both fall inside the window.
    expect(withRecord).toHaveLength(2);
    expect(withRecord.every((c) => c.recordCode !== null && c.status !== null)).toBe(true);
    expect(cells.filter((c) => c.recordId === null).every((c) => c.status === null)).toBe(true);
  });

  it("is scoped to the agent: another agent's records never show up", async () => {
    await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);

    const mine = await listWeeksForAgent(FIX.agentId);
    const other = await listWeeksForAgent(FIX.agentId2);

    expect(mine.find((c) => c.weekStart === W3)?.recordId).not.toBeNull();
    expect(other.find((c) => c.weekStart === W3)?.recordId).toBeNull();
  });
});

describe("saveDailyEntries", () => {
  it("rejects a date outside the week", async () => {
    await expect(
      saveDailyEntries(FIX.recordId, [{ dateIso: "2026-12-25", net: 1, scrap: 0 }], admin),
    ).rejects.toMatchObject({ code: "bad_date" });
    await expect(
      saveDailyEntries(FIX.recordId, [{ dateIso: "nonsense", net: 1, scrap: 0 }], admin),
    ).rejects.toMatchObject({ code: "bad_date" });
  });

  it.each([
    ["negative net", { net: -1, scrap: 0 }],
    ["negative scrap", { net: 0, scrap: -1 }],
    ["NaN net", { net: Number.NaN, scrap: 0 }],
  ])("rejects %s", async (_label, row) => {
    await expect(
      saveDailyEntries(FIX.recordId, [{ dateIso: day(1), ...row }], admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("rejects an empty row list", async () => {
    await expect(saveDailyEntries(FIX.recordId, [], admin)).rejects.toMatchObject({
      code: "bad_qty",
    });
  });

  it("stores net, scrap and the server-computed total", async () => {
    await saveDailyEntries(
      FIX.recordId,
      [
        { dateIso: day(1), net: 1000, scrap: 100 },
        { dateIso: day(2), net: 500, scrap: 50 },
      ],
      admin,
    );

    const rows = await prisma.registerDailyEntry.findMany({
      where: { weeklyRecordId: FIX.recordId },
      orderBy: { entryDate: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(Number(rows[0].netQty)).toBe(1000);
    expect(Number(rows[0].scrapQty)).toBe(100);
    expect(Number(rows[0].totalQty)).toBe(1100); // server-computed, not trusted
    expect(rows[0].enteredById).toBe(FIX.userId);
  });

  it("upserts an existing day rather than duplicating it", async () => {
    await seedEntries();
    await saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 42, scrap: 8 }], admin);

    const rows = await prisma.registerDailyEntry.findMany({
      where: { weeklyRecordId: FIX.recordId },
    });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].netQty)).toBe(42);
  });

  it("clears a day when both values are zero", async () => {
    await seedEntries();
    await saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 0, scrap: 0 }], admin);

    expect(
      await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } }),
    ).toBe(0);
  });

  it("saves the day's note (Excel's মন্তব্য column)", async () => {
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: day(1), net: 1000, scrap: 100, note: "Return from Pintu" }],
      admin,
    );

    const detail = await getRecordDetail(FIX.recordId);
    expect(detail.entries[0]?.note).toBe("Return from Pintu");
  });

  it("KEEPS a day that carries only a note (0 net, 0 scrap)", async () => {
    // Excel has days with no production but a material note; the 0/0 clear
    // rule must not swallow them.
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: day(2), net: 0, scrap: 0, note: "53 unit 1 bag with tana RETURN" }],
      admin,
    );

    const row = await prisma.registerDailyEntry.findFirst({
      where: { weeklyRecordId: FIX.recordId, entryDate: new Date(day(2)) },
    });
    expect(row).not.toBeNull();
    expect(Number(row?.netQty)).toBe(0);
    expect(row?.note).toBe("53 unit 1 bag with tana RETURN");

    // ...and clearing still works when there is no note to preserve.
    await saveDailyEntries(FIX.recordId, [{ dateIso: day(2), net: 0, scrap: 0 }], admin);
    expect(
      await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } }),
    ).toBe(0);
  });

  it("is blocked once the record is final", async () => {
    await seedEntries();
    await saveRecordFinal(FIX.recordId, admin);

    await expect(
      saveDailyEntries(FIX.recordId, [{ dateIso: day(2), net: 1, scrap: 0 }], admin),
    ).rejects.toMatchObject({ code: "final" });
  });
});

describe("addRecordMovement", () => {
  it.each([0, -5, Number.NaN])("rejects qty %s", async (qty) => {
    await expect(
      addRecordMovement(FIX.recordId, { kind: "given", stockItemId: FIX.itemId, qty }, admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("rejects an unknown kind", async () => {
    await expect(
      addRecordMovement(
        FIX.recordId,
        { kind: "teleported", stockItemId: FIX.itemId, qty: 10 },
        admin,
      ),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  // Only `given` is enterable by hand: opening arrives via carry-forward and
  // return/receive are gone for raw material (client decision 2026-12-18).
  it("accepts only kind=given", async () => {
    await setBalance(1000);
    const row = await addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty: 10 },
      admin,
    );
    expect(row.kind).toBe("given");

    for (const kind of ["opening", "received", "returned"]) {
      await expect(
        addRecordMovement(FIX.recordId, { kind, stockItemId: FIX.itemId, qty: 10 }, admin),
      ).rejects.toMatchObject({ code: "bad_qty" });
    }
  });

  it("posts the matching to_agent outflow and drops the warehouse balance", async () => {
    await setBalance(1000);
    const row = await addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty: 250, warehouseId: FIX.warehouseId },
      admin,
    );

    const bal = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
      },
    });
    expect(Number(bal.quantity)).toBe(750);

    // Scoped by refId: stock_movements is append-only, so earlier tests'
    // rows are still in the table.
    const mv = await prisma.stockMovement.findFirstOrThrow({
      where: { refType: "record_movement", refId: row.id },
    });
    expect(mv.kind).toBe("to_agent");
    expect(Number(mv.quantity)).toBe(250);
    expect(mv.warehouseId).toBe(FIX.warehouseId);
  });

  it("rolls the sheet row back when the warehouse holds too little", async () => {
    await setBalance(10);
    await expect(
      addRecordMovement(
        FIX.recordId,
        { kind: "given", stockItemId: FIX.itemId, qty: 500, warehouseId: FIX.warehouseId },
        admin,
      ),
    ).rejects.toMatchObject({ code: "insufficient" });

    expect(await prisma.recordMovement.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
    const bal = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
      },
    });
    expect(Number(bal.quantity)).toBe(10);
  });

  it("is blocked once the record is final", async () => {
    await seedEntries();
    await saveRecordFinal(FIX.recordId, admin);
    await expect(
      addRecordMovement(
        FIX.recordId,
        { kind: "given", stockItemId: FIX.itemId, qty: 10 },
        admin,
      ),
    ).rejects.toMatchObject({ code: "final" });
  });
});

describe("updateRecordMovement / deleteRecordMovement (corrections)", () => {
  async function given(qty: number): Promise<{ id: string }> {
    await setBalance(5000);
    return addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty, warehouseId: FIX.warehouseId },
      admin,
    );
  }

  async function balance(): Promise<number> {
    const row = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
      },
    });
    return Number(row.quantity);
  }

  it("raising a row posts the extra outflow and stamps correctedAt", async () => {
    const row = await given(100); // 5000 -> 4900
    expect(await balance()).toBe(4900);

    await updateRecordMovement(row.id, { qty: 250, note: "more" }, admin);

    expect(await balance()).toBe(4750);
    const fresh = await prisma.recordMovement.findUniqueOrThrow({ where: { id: row.id } });
    expect(Number(fresh.quantity)).toBe(250);
    expect(fresh.note).toBe("more");
    expect(fresh.correctedAt).not.toBeNull();

    const correction = await prisma.stockMovement.findFirstOrThrow({
      where: { refType: "record_movement_correction", refId: row.id },
    });
    expect(correction.kind).toBe("to_agent");
    expect(Number(correction.quantity)).toBe(150);
    expect(correction.note).toBe("correction");
  });

  it("lowering a row posts the compensating inflow", async () => {
    const row = await given(100); // 5000 -> 4900
    await updateRecordMovement(row.id, { qty: 40 }, admin);
    expect(await balance()).toBe(4960); // 60 g came back
  });

  it("deleting a row reverses everything it moved out", async () => {
    const row = await given(100);
    await updateRecordMovement(row.id, { qty: 150 }, admin); // net 150 out
    expect(await balance()).toBe(4850);

    await deleteRecordMovement(row.id, admin);

    expect(await balance()).toBe(5000);
    expect(await prisma.recordMovement.findUnique({ where: { id: row.id } })).toBeNull();
    expect(
      await prisma.auditLog.findFirst({ where: { action: "record_movement_deleted" } }),
    ).not.toBeNull();
  });

  it("rejects a non-positive corrected qty", async () => {
    const row = await given(100);
    await expect(
      updateRecordMovement(row.id, { qty: 0 }, admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
    expect(await balance()).toBe(4900); // untouched
  });
});

describe("saveDailyEntries -> finished biri stock", () => {
  const stock = { warehouseId: FIX.warehouseId, biriItemId: FIX.itemId2 };

  async function posted(entryDate: string, cat: "net" | "scrap"): Promise<number> {
    const entry = await prisma.registerDailyEntry.findUnique({
      where: {
        weeklyRecordId_entryDate: { weeklyRecordId: FIX.recordId, entryDate: new Date(entryDate) },
      },
    });
    if (!entry) return 0; // cleared days have no entry left to sum against
    const rows = await prisma.stockMovement.findMany({
      where: { refType: `daily_entry:${cat}`, refId: entry.id },
      select: { quantity: true },
    });
    return rows.reduce((a, r) => a + Number(r.quantity), 0);
  }

  it("posts net and scrap as two tagged inflows", async () => {
    await setBalance(0, FIX.itemId2, FIX.warehouseId);
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-01", net: 1000, scrap: 100 }],
      admin,
      stock,
    );

    expect(await posted("2026-12-01", "net")).toBe(1000);
    expect(await posted("2026-12-01", "scrap")).toBe(100);

    const bal = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId },
      },
    });
    expect(Number(bal.quantity)).toBe(1100);
  });

  it("re-saving posts only the delta, and a clear reverses it", async () => {
    await setBalance(0, FIX.itemId2, FIX.warehouseId);
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-02", net: 500, scrap: 0 }],
      admin,
      stock,
    );
    // Edit up: only the +300 difference is posted.
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-02", net: 800, scrap: 0 }],
      admin,
      stock,
    );
    expect(await posted("2026-12-02", "net")).toBe(800);

    // Clear the day (0/0, no note): everything it posted comes back.
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-02", net: 0, scrap: 0 }],
      admin,
      stock,
    );
    expect(await posted("2026-12-02", "net")).toBe(0);
    expect(
      await prisma.registerDailyEntry.findUnique({
        where: {
          weeklyRecordId_entryDate: {
            weeklyRecordId: FIX.recordId,
            entryDate: new Date("2026-12-02"),
          },
        },
      }),
    ).toBeNull();
  });

  it("saves the sheet only when no stock target is given", async () => {
    await setBalance(0, FIX.itemId2, FIX.warehouseId);
    await saveDailyEntries(FIX.recordId, [{ dateIso: "2026-12-03", net: 400, scrap: 50 }], admin);
    expect(await posted("2026-12-03", "net")).toBe(0);
    const bal = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId },
      },
    });
    expect(Number(bal.quantity)).toBe(0);
  });
});

describe("addRecordPayment", () => {
  it.each([0, -1, Number.NaN])("rejects amount %s", async (amount) => {
    await expect(
      addRecordPayment(FIX.recordId, { kind: "advance", amount }, admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("rejects an unknown kind", async () => {
    await expect(
      addRecordPayment(FIX.recordId, { kind: "bribe", amount: 100 }, admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("stores a payment and audits it", async () => {
    const payment = await addRecordPayment(
      FIX.recordId,
      { kind: "advance", amount: 500, paidOnIso: day(2) },
      admin,
    );
    expect(Number(payment.amount)).toBe(500);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "record_payment_added", entityId: FIX.recordId },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ kind: "advance", amount: 500 });
  });

  it("is blocked once the record is final", async () => {
    await seedEntries();
    await saveRecordFinal(FIX.recordId, admin);
    await expect(
      addRecordPayment(FIX.recordId, { kind: "advance", amount: 100 }, admin),
    ).rejects.toMatchObject({ code: "final" });
  });
});

describe("saveRecordFinal", () => {
  it("refuses a record with no daily entries", async () => {
    await expect(saveRecordFinal(FIX.recordId, admin)).rejects.toMatchObject({
      code: "no_entries",
    });
  });

  it("locks the record and records who did it", async () => {
    await seedEntries();
    const updated = await saveRecordFinal(FIX.recordId, admin);

    expect(updated.isFinal).toBe(true);
    expect(updated.finalById).toBe(FIX.userId);
    expect(updated.finalAt).not.toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_finalized", entityId: FIX.recordId },
    });
    expect(audit?.after).toMatchObject({ entryCount: 1 });
  });

  it("refuses a second final save", async () => {
    await seedEntries();
    await saveRecordFinal(FIX.recordId, admin);
    await expect(saveRecordFinal(FIX.recordId, admin)).rejects.toMatchObject({ code: "final" });
  });
});

describe("getRecordDetail", () => {
  it("returns the sheet rows and a live footer", async () => {
    await seedEntries();
    await setBalance(5000);
    await addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty: 2000, note: "carry" },
      admin,
    );
    await addRecordPayment(FIX.recordId, { kind: "advance", amount: 300 }, admin);

    const detail = await getRecordDetail(FIX.recordId);

    expect(detail.entries).toHaveLength(1);
    expect(detail.entries[0].net).toBe(1000);
    expect(detail.entries[0].total).toBe(1100);
    expect(detail.movements).toHaveLength(1);
    expect(detail.movements[0].stockItem.code).toBe(FIX.itemCode);
    expect(detail.payments).toHaveLength(1);
    expect(detail.footer.netTotal).toBe(1000);
    expect(detail.footer.scrapTotal).toBe(100);
    expect(detail.canEdit).toBe(true);
    expect(detail.materials.length).toBeGreaterThan(0); // rate-carrying raws
  });

  it("reports canEdit=false once final", async () => {
    await seedEntries();
    await saveRecordFinal(FIX.recordId, admin);
    const detail = await getRecordDetail(FIX.recordId);
    expect(detail.canEdit).toBe(false);
  });

});

describe("closeRecord / reopenRecord", () => {
  it("refuses to close a draft record", async () => {
    await expect(closeRecord(FIX.recordId2, admin)).rejects.toBeInstanceOf(RecordError);
    await expect(closeRecord(FIX.recordId2, admin)).rejects.toMatchObject({ code: "not_final" });
  });

  it("closes a final record into an immutable snapshot", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    const closed = await closeRecord(FIX.recordId2, admin);

    expect(closed.status).toBe("closed");
    expect(closed.closedAt).not.toBeNull();

    const closing = await prisma.weeklyClosing.findFirst({
      where: { weeklyRecordId: FIX.recordId2 },
      orderBy: { computedAt: "desc" },
    });
    expect(closing).not.toBeNull();
    expect(Number(closing!.netTotal)).toBe(1000);
    expect(Number(closing!.scrapTotal)).toBe(100);
    expect(closing!.snapshot).toHaveProperty("materials");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_closed", entityId: FIX.recordId2 },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ netTotal: 1000, scrapTotal: 100 });
  });

  it("refuses to close twice", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);
    await expect(closeRecord(FIX.recordId2, admin)).rejects.toMatchObject({ code: "closed" });
  });

  it("rejects UPDATE and DELETE on the closing snapshot (database)", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const closing = await prisma.weeklyClosing.findFirst({
      where: { weeklyRecordId: FIX.recordId2 },
      orderBy: { computedAt: "desc" },
    });

    await expect(
      prisma.weeklyClosing.update({ where: { id: closing!.id }, data: { due: 999 } }),
    ).rejects.toThrow();
    await expect(prisma.weeklyClosing.delete({ where: { id: closing!.id } })).rejects.toThrow();
  });

  it("reopen restores a fully editable draft", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const reopened = await reopenRecord(FIX.recordId2, admin);
    expect(reopened.status).toBe("open");
    expect(reopened.isFinal).toBe(false);
    expect(reopened.closedAt).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_reopened", entityId: FIX.recordId2 },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ status: "open", isFinal: false });
  });

  it("reopen refuses a record that is not closed", async () => {
    await expect(reopenRecord(FIX.recordId2, admin)).rejects.toMatchObject({ code: "not_found" });
  });

  it("a reopened record can be closed again (snapshots append, never edit)", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const firstCount = await prisma.weeklyClosing.count({
      where: { weeklyRecordId: FIX.recordId2 },
    });

    await reopenRecord(FIX.recordId2, admin);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const secondCount = await prisma.weeklyClosing.count({
      where: { weeklyRecordId: FIX.recordId2 },
    });
    expect(secondCount).toBe(firstCount + 1); // appended, not overwritten
  });
});

