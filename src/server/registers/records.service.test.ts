import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { assignBook } from "@/server/registers/books";
import {
  RecordError,
  addRecordMovement,
  addRecordPayment,
  closeRecord,
  createRecord,
  getRecordDetail,
  listRecordsForWeek,
  listWeeks,
  listWeeksForAgent,
  openWeekForAgent,
  reopenRecord,
  saveDailyEntries,
  saveRecordFinal,
} from "@/server/registers/records";

import { FIX, cleanFixtures, resetRecords, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for weekly register records (PLAN §5.3 / M4) - the heart of
 * the client's spreadsheet.
 *
 * Lifecycle under test: draft -> final save (locked) -> close (immutable
 * snapshot) -> reopen (admin). Plus row-scoped visibility (§6.3), the Sl. No.
 * sequence and carry-forward between weeks.
 *
 * Ctx is `{ userId, canAssign }`; the fixture book is UNASSUNTED, so a
 * non-admin cannot mutate it (canMutateBook requires an exact match).
 */

const admin = { userId: FIX.userId, canAssign: true };
const stranger = { userId: "someone-else", canAssign: false };

/** Week 1 of the fixture (Mon 2026-11-30 .. Sun 2026-12-06). */
const W1 = { start: "2026-11-30", end: "2026-12-06" };
/** Week 2 - the record tests are allowed to CLOSE. */
const W2 = { start: "2026-12-07", end: "2026-12-13" };
/** A later week, for sequence and carry-forward tests. */
const W3 = "2026-12-14";
/** A week BEFORE the fixture record - nothing precedes it, so its opening
 *  source is always "manual" even after earlier runs closed week 2. */
const W0 = "2026-11-23";

beforeAll(seedFixtures);
beforeEach(resetRecords);
afterAll(cleanFixtures);

const day = (n: number) => `2026-12-0${n}`; // inside W1

async function seedEntries(recordId: string = FIX.recordId, dateIso = day(1)): Promise<void> {
  await saveDailyEntries(recordId, [{ dateIso, net: 1000, scrap: 100 }], admin);
}

describe("createRecord", () => {
  it("rejects an unparseable week", async () => {
    await expect(
      createRecord({ bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: "nope" }, admin),
    ).rejects.toMatchObject({ code: "bad_date" });
  });

  it("rejects an unknown agent", async () => {
    await expect(
      createRecord({ bookId: FIX.bookId, agentId: "ghost", weekStartIso: W3 }, admin),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("rejects a duplicate book+agent+week", async () => {
    await createRecord({ bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W3 }, admin);
    await expect(
      createRecord({ bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W3 }, admin),
    ).rejects.toMatchObject({ code: "exists" });
  });

  it("refuses a caller who cannot mutate the book (row scoping)", async () => {
    await expect(
      createRecord({ bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W3 }, stranger),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("numbers records sequentially within a week (Sl. No.)", async () => {
    const first = await createRecord(
      { bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W3 },
      admin,
    );
    const second = await createRecord(
      { bookId: FIX.bookId, agentId: FIX.agentId2, weekStartIso: W3 },
      admin,
    );

    // recordCodeFor zero-pads: 01, 02, ...
    expect(first.recordCode).toBe("01");
    expect(second.recordCode).toBe("02");
    expect(second.weekStart.toISOString().slice(0, 10)).toBe(W3);
    expect(second.weekEnd.toISOString().slice(0, 10)).toBe("2026-12-20");
  });

  it("starts as a manual draft when nothing precedes it", async () => {
    const record = await createRecord(
      { bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W0 },
      admin,
    );
    expect(record.openingSource).toBe("manual");
    expect(record.isFinal).toBe(false);
    expect(record.status).toBe("open");
  });

  it("carries forward when the previous week was closed", async () => {
    // Close week 2, then ask for week 3: openingSource must be "carry".
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const record = await createRecord(
      { bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W3 },
      admin,
    );
    expect(record.openingSource).toBe("carry");
  });

  it("writes an audit row", async () => {
    const record = await createRecord(
      { bookId: FIX.bookId, agentId: FIX.agentId, weekStartIso: W3 },
      admin,
    );
    const audit = await prisma.auditLog.findFirst({
      where: { action: "weekly_record_created", entityId: record.id },
    });
    // Assert against what the record actually says: an earlier test may have
    // closed week 2, in which case this record legitimately carries forward.
    expect(audit?.after).toMatchObject({
      recordCode: "01",
      openingSource: record.openingSource,
    });
  });
});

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

  it("opens a BOOKLESS record - the book column is gone from this flow", async () => {
    // W0 precedes every fixture record, so its opening source is deterministic
    // ("manual") regardless of what an earlier test closed.
    const record = await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W0 }, admin);

    expect(record.registerBookId).toBeNull();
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

  it("leaves the book pages' records untouched", async () => {
    await openWeekForAgent({ agentId: FIX.agentId, weekStartIso: W3 }, admin);

    // The fixture records still belong to their book: opening from the agent
    // page must not steal or reassign them.
    const fixture = await prisma.weeklyRecord.findUniqueOrThrow({
      where: { id: FIX.recordId },
      select: { registerBookId: true },
    });
    expect(fixture.registerBookId).toBe(FIX.bookId);
    expect(await listRecordsForWeek(FIX.bookId, W1.start, admin)).toHaveLength(1);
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

    const detail = await getRecordDetail(FIX.recordId, admin);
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

  it("refuses a caller who cannot mutate the book", async () => {
    await expect(
      saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 1, scrap: 0 }], stranger),
    ).rejects.toMatchObject({ code: "forbidden" });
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
      addRecordMovement(FIX.recordId, { kind: "received", stockItemId: FIX.itemId, qty }, admin),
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

  it("accepts each legal kind", async () => {
    for (const kind of ["opening", "given", "received", "returned"]) {
      const row = await addRecordMovement(
        FIX.recordId,
        { kind, stockItemId: FIX.itemId, qty: 10 },
        admin,
      );
      expect(row.kind).toBe(kind);
    }
  });

  it("is blocked once the record is final", async () => {
    await seedEntries();
    await saveRecordFinal(FIX.recordId, admin);
    await expect(
      addRecordMovement(
        FIX.recordId,
        { kind: "received", stockItemId: FIX.itemId, qty: 10 },
        admin,
      ),
    ).rejects.toMatchObject({ code: "final" });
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
    await addRecordMovement(
      FIX.recordId,
      { kind: "opening", stockItemId: FIX.itemId, qty: 2000, note: "carry" },
      admin,
    );
    await addRecordPayment(FIX.recordId, { kind: "advance", amount: 300 }, admin);

    const detail = await getRecordDetail(FIX.recordId, admin);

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
    const detail = await getRecordDetail(FIX.recordId, admin);
    expect(detail.canEdit).toBe(false);
  });

  it("is visible to a stranger while the book is unassigned", async () => {
    await expect(getRecordDetail(FIX.recordId, stranger)).resolves.toBeDefined();
  });

  it("is hidden once the book is assigned to somebody else (row scoping)", async () => {
    await assignBook(FIX.bookId, FIX.ownerId, FIX.userId);
    try {
      await expect(getRecordDetail(FIX.recordId, stranger)).rejects.toMatchObject({
        code: "forbidden",
      });
      // The owner still sees it.
      await expect(
        getRecordDetail(FIX.recordId, { userId: FIX.ownerId, canAssign: false }),
      ).resolves.toBeDefined();
    } finally {
      await assignBook(FIX.bookId, null, FIX.userId);
    }
  });

  it("refuses writes from a stranger while assigned to somebody else", async () => {
    await assignBook(FIX.bookId, FIX.ownerId, FIX.userId);
    try {
      await expect(
        saveDailyEntries(FIX.recordId, [{ dateIso: day(1), net: 1, scrap: 0 }], stranger),
      ).rejects.toMatchObject({ code: "forbidden" });
    } finally {
      await assignBook(FIX.bookId, null, FIX.userId);
    }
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

  it("reopen is admin-only", async () => {
    await seedEntries(FIX.recordId2, W2.start);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    await expect(reopenRecord(FIX.recordId2, stranger)).rejects.toMatchObject({
      code: "forbidden",
    });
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

describe("week listing", () => {
  it("returns 8 week cells and attaches the fixture record", async () => {
    const anchor = new Date("2026-12-03T12:00:00Z"); // inside W1
    const cells = await listWeeks(FIX.bookId, admin, anchor);

    expect(cells).toHaveLength(8); // 5 back + this + 2 ahead
    const mine = cells.find((c) => c.recordId === FIX.recordId);
    expect(mine).toBeDefined();
    expect(mine!.weekStart).toBe(W1.start);
    expect(mine!.status).toBe("open");
    expect(mine!.agentName).toBe("Service Agent");
  });

  it("lists the records of one week", async () => {
    const records = await listRecordsForWeek(FIX.bookId, W1.start, admin);
    expect(records.map((r) => r.id)).toContain(FIX.recordId);
    expect(records.every((r) => r.weekStart.toISOString().slice(0, 10) === W1.start)).toBe(true);
  });

  it("refuses a caller who cannot see the book", async () => {
    await assignBook(FIX.bookId, FIX.ownerId, FIX.userId);
    try {
      await expect(listWeeks(FIX.bookId, stranger)).rejects.toMatchObject({ code: "missing" });
    } finally {
      await assignBook(FIX.bookId, null, FIX.userId);
    }
  });
});
