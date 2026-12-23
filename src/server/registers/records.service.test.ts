import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  addRecordMovement,
  addRecordPayment,
  deleteRecordEntry,
  deleteRecordMovement,
  deleteRecordPayment,
  entryStockTarget,
  getRecordDetail,
  listWeeksForAgent,
  liveFootersForAgent,
  liveFootersForAgents,
  openWeekForAgent,
  recordForDate,
  saveDailyEntries,
  updateRecordMovement,
  updateRecordPayment,
} from "@/server/registers/records";
import { listMovements } from "@/server/stock/movements";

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
 * Weeks NEVER freeze (client decision 2026-12-19): there is no final-save,
 * no close, no reopen - everything a closed week used to guarantee is now
 * live: `liveFootersForAgent` threads week N's balance and DUE into week
 * N+1 on every read, and an edit to an earlier week changes the later ones
 * immediately. Plus row visibility, the Sl. No. sequence, and the raw-row
 * writes the entry page makes.
 */

const admin = { userId: FIX.userId, canAssign: true };

/** Week 2 of the fixture - the later half of the fixture pair. */
const W2 = { start: "2026-12-07", end: "2026-12-13" };
/** A later week, for sequence and carry-forward tests. */
const W3 = "2026-12-14";
/** A week BEFORE the fixture record - nothing precedes it, so its footer is
 *  deterministic (opening 0, prevDue 0) regardless of earlier runs. */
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

  it("opens a week record with the deterministic first Sl. No.", async () => {
    // W0 precedes every fixture record, so it is always the first of its week.
    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W0 }, admin);

    expect(record.agentId).toBe(FIX.agentId);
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

  it("writes NO opening rows - the carry is read live, never materialised", async () => {
    await seedEntries(FIX.recordId2, W2.start);

    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);

    const openings = await prisma.recordMovement.count({
      where: { weeklyRecordId: record.id, kind: "opening" },
    });
    expect(openings).toBe(0);
    // ...and the live chain still shows the carry (see liveFootersForAgent).
    const chain = await liveFootersForAgent(FIX.agentId);
    const w2 = chain.rows.find((r) => r.id === FIX.recordId2);
    expect(w2?.footer.netTotal).toBe(1000);
  });

  it("writes an audit row", async () => {
    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_created", entityId: record.id },
    });
    expect(audit?.after).toMatchObject({ recordCode: "01" });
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
    expect(withRecord.every((c) => c.recordCode !== null)).toBe(true);
    expect(cells.filter((c) => c.recordId === null).every((c) => !c.hasEntries)).toBe(true);

    // The dot tracks raw data: a cell lights up once its week has a day row.
    await seedEntries();
    const filled = (await listWeeksForAgent(FIX.agentId)).find(
      (c) => c.weekStart === FIX.weekStart,
    );
    expect(filled?.hasEntries).toBe(true);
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

  it("stays editable forever (weeks never freeze)", async () => {
    // The client decision that replaced final-save: a saved day can be
    // corrected at any time, by anyone holding register.entry.
    await seedEntries();
    await saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 42, scrap: 8 }], admin);

    const rows = await prisma.registerDailyEntry.findMany({
      where: { weeklyRecordId: FIX.recordId },
    });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].netQty)).toBe(42);
    expect(rows[0].enteredById).toBe(FIX.userId);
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

  it("stores the hand-over date the form posted (day-row placement)", async () => {
    await setBalance(1000);
    const row = await addRecordMovement(
      FIX.recordId,
      {
        kind: "given",
        stockItemId: FIX.itemId,
        qty: 10,
        occurredAtIso: "2026-12-03",
      },
      admin,
    );
    expect(row.occurredAt.toISOString().slice(0, 10)).toBe("2026-12-03");
  });

  it("rejects an unparseable hand-over date", async () => {
    await expect(
      addRecordMovement(
        FIX.recordId,
        { kind: "given", stockItemId: FIX.itemId, qty: 10, occurredAtIso: "nonsense" },
        admin,
      ),
    ).rejects.toMatchObject({ code: "bad_date" });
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

  // The assign picker and the ledgers read the SHEET date; `occurredAt` keeps
  // the save time because reports and payment history read it (client
  // decision 2026-12-23: display the entry date, store the save time).
  it("shows the ENTRY date on the row while occurredAt stays the save time", async () => {
    await setBalance(0, FIX.itemId2, FIX.warehouseId);
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-01", net: 500, scrap: 0 }],
      admin,
      stock,
    );

    const entry = await prisma.registerDailyEntry.findUniqueOrThrow({
      where: {
        weeklyRecordId_entryDate: { weeklyRecordId: FIX.recordId, entryDate: new Date("2026-12-01") },
      },
    });
    const rows = await listMovements({ kind: "biri_received", take: 100 });
    const row = rows.find((r) => r.refId === entry.id && r.refType === "daily_entry:net");
    expect(row, "the net posting must be listed").toBeDefined();

    // What the picker / ledger show: the date picked at entry time.
    expect(row!.displayDate.toISOString().slice(0, 10)).toBe("2026-12-01");
    // What the database keeps: when the save ran (reports read this).
    expect(row!.occurredAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    // A non-daily-entry movement shows its own timestamp - no change there.
    const other = rows.find((r) => !r.refType?.startsWith("daily_entry:"));
    if (other) expect(other.displayDate).toEqual(other.occurredAt);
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
    expect(detail.materials.length).toBeGreaterThan(0); // rate-carrying raws
  });

  it("recomputes the footer after an edit (no snapshot to lag behind)", async () => {
    await seedEntries();
    let detail = await getRecordDetail(FIX.recordId);
    expect(detail.footer.netTotal).toBe(1000);

    await saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 2500, scrap: 0 }], admin);

    detail = await getRecordDetail(FIX.recordId);
    expect(detail.footer.netTotal).toBe(2500);
  });
});

describe("liveFootersForAgent (the never-freeze chain)", () => {
  function itemRow(chain: Awaited<ReturnType<typeof liveFootersForAgent>>, recordId: string) {
    const row = chain.rows.find((r) => r.id === recordId);
    if (!row) throw new Error(`no chain row for ${recordId}`);
    return row;
  }

  it("week 1 starts at opening 0 / prevDue 0", async () => {
    await seedEntries();

    const chain = await liveFootersForAgent(FIX.agentId);
    const row = itemRow(chain, FIX.recordId);

    expect(row.prev).toBeNull();
    expect(row.footer.netTotal).toBe(1000);
    // prevDue contributes 0: only হপ্তা (1000 × 0.21) sits on this week.
    expect(row.footer.due).toBe(-210);
  });

  it("week 2 carries week 1's balance and DUE with NO close involved", async () => {
    await seedEntries(); // week 1: net 1000, scrap 100
    await setBalance(5000);
    await addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty: 2000, warehouseId: FIX.warehouseId },
      admin,
    );
    await addRecordPayment(FIX.recordId, { kind: "advance", amount: 300 }, admin);

    const chain = await liveFootersForAgent(FIX.agentId);
    const w1 = itemRow(chain, FIX.recordId);
    const w2 = itemRow(chain, FIX.recordId2);

    // জের of week 1 = given 2000 − খরচ (1100 × 0.44 = 484) = 1516,
    // and week 2's opening (provided) is exactly that - nothing was closed.
    const w1Item = w1.footer.materials.find((m) => m.stockItemId === FIX.itemId);
    const w2Item = w2.footer.materials.find((m) => m.stockItemId === FIX.itemId);
    expect(Number(w1Item?.balance)).toBe(1516);
    expect(Number(w2Item?.provided)).toBe(1516);

    // DUE of week 1 = 300 paid − 1000 × 0.21 হপ্তা = 90, carried into
    // week 2 (which adds nothing of its own).
    expect(w1.footer.due).toBe(90);
    expect(w2.footer.due).toBe(90);
  });

  it("editing an earlier week changes the later week on the NEXT read", async () => {
    await seedEntries();
    await setBalance(5000);
    await addRecordMovement(
      FIX.recordId,
      { kind: "given", stockItemId: FIX.itemId, qty: 2000, warehouseId: FIX.warehouseId },
      admin,
    );

    const before = itemRow(await liveFootersForAgent(FIX.agentId), FIX.recordId2);
    const beforeProvided = Number(
      before.footer.materials.find((m) => m.stockItemId === FIX.itemId)?.provided,
    );
    expect(beforeProvided).toBe(1516);

    // Week 1 grows: খরচ rises, জেر falls - and week 2 sees it immediately,
    // because nothing was ever snapshotted.
    await saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 2000, scrap: 0 }], admin);

    const after = itemRow(await liveFootersForAgent(FIX.agentId), FIX.recordId2);
    const afterProvided = Number(
      after.footer.materials.find((m) => m.stockItemId === FIX.itemId)?.provided,
    );
    // 2000 given − 2000 × 0.44 = 1120
    expect(afterProvided).toBe(1120);
  });

  it("counts manual opening rows (the first-week opening path)", async () => {
    await prisma.recordMovement.create({
      data: {
        weeklyRecordId: FIX.recordId,
        kind: "opening",
        stockItemId: FIX.itemId,
        quantity: 500,
        occurredAt: new Date(FIX.weekStart),
      },
    });

    const chain = await liveFootersForAgent(FIX.agentId);
    const row = itemRow(chain, FIX.recordId);
    expect(Number(row.footer.materials.find((m) => m.stockItemId === FIX.itemId)?.provided)).toBe(
      500,
    );
  });
});

describe("liveFootersForAgents (the agents list-page helper)", () => {
  it("returns one chain per known agent and skips ids that vanished", async () => {
    const map = await liveFootersForAgents([FIX.agentId, "ghost-agent"]);

    expect(map.has(FIX.agentId)).toBe(true);
    expect(map.get(FIX.agentId)?.agent.id).toBe(FIX.agentId);
    // The ghost throws RecordError inside liveFootersForAgent and is dropped
    // rather than failing the whole list page.
    expect(map.has("ghost-agent")).toBe(false);
    expect(map.size).toBe(1);
  });

  it("prices each agent's LATEST week for the list's DUE column", async () => {
    await seedEntries(); // week 1: net 1000 -> হপ্তা 210 -> DUE -210

    const map = await liveFootersForAgents([FIX.agentId]);
    const rows = map.get(FIX.agentId)!.rows;
    const last = rows[rows.length - 1];

    // The list reads the most recent week's live DUE (no closing to read):
    // week 1 earns 210 and pays nothing, week 2 adds nothing of its own.
    expect(last.id).toBe(FIX.recordId2);
    expect(last.footer.due).toBe(-210);
  });
});

describe("recordForDate (the single-day forms' week resolution)", () => {
  it("rejects an unparseable date and an unknown agent", async () => {
    await expect(
      recordForDate({ agentId: FIX.agentId, dateIso: "nope" }, admin),
    ).rejects.toMatchObject({ code: "bad_date" });
    await expect(
      recordForDate({ agentId: "ghost", dateIso: "2026-12-01" }, admin),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("returns the fixture record for a day inside its week", async () => {
    const record = await recordForDate({ agentId: FIX.agentId, dateIso: "2026-12-03" }, admin);
    expect(record.id).toBe(FIX.recordId);
  });

  it("normalises ANY day of the week to the same Monday record", async () => {
    const tue = await recordForDate({ agentId: FIX.agentId, dateIso: "2026-12-01" }, admin);
    const sun = await recordForDate({ agentId: FIX.agentId, dateIso: "2026-12-06" }, admin);
    expect(tue.id).toBe(FIX.recordId);
    expect(sun.id).toBe(FIX.recordId);
  });

  it("creates a missing week with the week's next Sl. No. and an audit row", async () => {
    // 2026-12-14 (a Monday) has no fixture record; another agent's record in
    // the SAME week makes it the sequence's second code, exactly like the
    // explicit open-week flow.
    await openWeekForAgent({ agentId: FIX.agentId2, weekStartIso: "2026-12-14" }, admin);

    const record = await recordForDate({ agentId: FIX.agentId, dateIso: "2026-12-16" }, admin);

    expect(record.weekStart.toISOString().slice(0, 10)).toBe("2026-12-14");
    expect(record.weekEnd.toISOString().slice(0, 10)).toBe("2026-12-20");
    expect(record.recordCode).toBe("02"); // first was agent 2's, opened above
    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_created", entityId: record.id },
    });
    expect(audit?.after).toMatchObject({ agentId: FIX.agentId, weekStart: "2026-12-14" });

    // A second call for any day of that week finds it instead of duplicating.
    const again = await recordForDate({ agentId: FIX.agentId, dateIso: "2026-12-19" }, admin);
    expect(again.id).toBe(record.id);
  });

  it("scopes records per agent", async () => {
    const mine = await recordForDate({ agentId: FIX.agentId, dateIso: "2026-12-16" }, admin);
    const other = await recordForDate({ agentId: FIX.agentId2, dateIso: "2026-12-16" }, admin);
    expect(mine.recordCode).toBe("01"); // first of that week, opened here
    expect(other.id).not.toBe(mine.id);
    expect(other.recordCode).toBe("02"); // the sequence keeps counting
  });
});

describe("deleteRecordEntry (the history row's Delete)", () => {
  const stock = { warehouseId: FIX.warehouseId, biriItemId: FIX.itemId2 };

  async function postedTotal(entryId: string): Promise<number> {
    const rows = await prisma.stockMovement.findMany({
      where: {
        refType: { in: ["daily_entry:net", "daily_entry:scrap"] },
        refId: entryId,
      },
      select: { quantity: true },
    });
    return rows.reduce((a, r) => a + Number(r.quantity), 0);
  }

  it("reverses the finished biri it posted, then drops the row", async () => {
    await setBalance(0, FIX.itemId2, FIX.warehouseId);
    await saveDailyEntries(
      FIX.recordId,
      [{ dateIso: "2026-12-01", net: 1000, scrap: 100 }],
      admin,
      stock,
    );
    const entry = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId },
    });
    expect(await postedTotal(entry.id)).toBe(1100);
    const bal = async () =>
      Number(
        (
          await prisma.stockBalance.findUniqueOrThrow({
            where: {
              stockItemId_warehouseId: {
                stockItemId: FIX.itemId2,
                warehouseId: FIX.warehouseId,
              },
            },
          })
        ).quantity,
      );
    expect(await bal()).toBe(1100);

    await deleteRecordEntry(entry.id, admin);

    expect(await postedTotal(entry.id)).toBe(0); // net + scrap both unwound
    expect(await bal()).toBe(0); // ...and the warehouse got it back
    expect(await prisma.registerDailyEntry.findUnique({ where: { id: entry.id } })).toBeNull();
    expect(
      await prisma.auditLog.findFirst({ where: { action: "daily_entry_deleted" } }),
    ).not.toBeNull();
  });

  it("deletes a sheet-only entry without touching stock", async () => {
    await saveDailyEntries(FIX.recordId, [{ dateIso: "2026-12-02", net: 50, scrap: 5 }], admin);
    const entry = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId },
    });

    await deleteRecordEntry(entry.id, admin);

    expect(await prisma.registerDailyEntry.findUnique({ where: { id: entry.id } })).toBeNull();
    expect(await entryStockTarget(entry.id)).toBeNull();
  });

  it("rejects a row that does not exist", async () => {
    await expect(deleteRecordEntry("ghost-entry", admin)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("updateRecordPayment / deleteRecordPayment", () => {
  async function payment(paidOnIso = "2026-12-02") {
    return addRecordPayment(
      FIX.recordId,
      { kind: "advance", amount: 500, paidOnIso, note: "first" },
      admin,
    );
  }

  it("edits the scalars and audits it", async () => {
    const row = await payment();

    const updated = await updateRecordPayment(
      row.id,
      { kind: "payment", amount: 250, paidOnIso: "2026-12-02", note: "half" },
      admin,
    );

    expect(Number(updated.amount)).toBe(250);
    expect(updated.kind).toBe("payment");
    expect(updated.note).toBe("half");
    const audit = await prisma.auditLog.findFirst({
      where: { action: "record_payment_updated" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ paymentId: row.id, moved: false });
  });

  it("moves the row into the week its corrected date falls in", async () => {
    const row = await payment(); // 2026-12-02 -> fixture week 1

    const updated = await updateRecordPayment(
      row.id,
      { kind: "advance", amount: 500, paidOnIso: "2026-12-10", note: "first" },
      admin,
    );

    expect(updated.paidOn.toISOString().slice(0, 10)).toBe("2026-12-10");
    // Week 2 of the fixture pair owns 12-07..12-13: the row followed its day.
    expect(updated.weeklyRecordId).toBe(FIX.recordId2);
    const audit = await prisma.auditLog.findFirst({
      where: { action: "record_payment_updated" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ moved: true });
  });

  it.each([0, -1, Number.NaN])("rejects amount %s", async (amount) => {
    const row = await payment();
    await expect(
      updateRecordPayment(row.id, { kind: "advance", amount, paidOnIso: "2026-12-02" }, admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("rejects an unknown kind and an unparseable date", async () => {
    const row = await payment();
    await expect(
      updateRecordPayment(row.id, { kind: "bribe", amount: 10, paidOnIso: "2026-12-02" }, admin),
    ).rejects.toMatchObject({ code: "bad_qty" });
    await expect(
      updateRecordPayment(row.id, { kind: "advance", amount: 10, paidOnIso: "nope" }, admin),
    ).rejects.toMatchObject({ code: "bad_date" });
    await expect(
      updateRecordPayment("ghost-payment", { kind: "advance", amount: 10 }, admin),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("deletes a payment and audits it", async () => {
    const row = await payment();

    await deleteRecordPayment(row.id, admin);

    expect(await prisma.recordPayment.findUnique({ where: { id: row.id } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: "record_payment_deleted" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ paymentId: row.id, amount: 500 });
    await expect(deleteRecordPayment("ghost-payment", admin)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

