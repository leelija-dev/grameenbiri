import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { correctPackagingAction, createPackagingAction } from "./actions";

/**
 * Tests for the packaging SERVER ACTIONS (PLAN M7 + stock split 2026-12-17).
 *
 * Actions report success and failure purely through `redirect()` targets, so
 * that is what these assert on - alongside the real permission check and the
 * real database write, neither of which is mocked (see vitest.setup.ts).
 *
 * The Bengali-digit case is the P8 requirement end to end: the browser sends
 * raw text because HTML type=number cannot hold ০-৯, and the action must turn
 * "৭" into 7 rather than NaN.
 *
 * Stock half: a money-only entry still never moves stock. An entry that
 * carries brand counts DOES - it posts the packaged product in directly, one
 * `from_packaging` line per counted brand (client decision 2026-12-23: no
 * receipt tab), and refuses to be written at all when the conversion or the
 * output warehouse is missing.
 */

const FIXTURE_CONVERSION = {
  binduBiriPerPacket: 0,
  gramBiriPerPacket: 0,
  filterBiriPerPacket: 0,
  otherBiriPerPacket: 0,
  binduItemId: FIX.itemId,
  gramItemId: FIX.itemId,
  filterItemId: FIX.itemId,
  otherItemId: FIX.itemId,
  packagingOutputItemId: FIX.itemId,
};

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.packagingEntry.deleteMany({});
  // Restore the fixture conversion: a previous test in this file may have
  // cleared a mapping or set rates, and the shared database carries that on.
  await prisma.appSetting.update({ where: { id: "singleton" }, data: FIXTURE_CONVERSION });
  await prisma.stockBalance.upsert({
    where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
    update: { quantity: 0 },
    create: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, quantity: 0 },
  });
});

/** What the CREATE dialog posts: money only, no brand counts. */
const base = {
  entryDate: "2026-12-01",
  packagingAgentId: FIX.packagingAgentId,
  work: "500",
  payDate: "",
  payAmount: "200",
  remarks: "",
};

/** Where a save lands when the form posts no `returnTo` (the fallback the
 *  actions build from the posted agent). */
const back = `/packaging-agents/${FIX.packagingAgentId}?tab=entries`;

/**
 * What the CORRECTION dialog posts: it still carries the stored counts and
 * bag as read-only fields, so the action never sees a missing one (a missing
 * count would parse to NaN and poison totalPic).
 *
 * `outputWarehouseId` rides along because these tests CREATE the row first -
 * counts need somewhere to land on create. A correction never posts stock, so
 * the field is ignored once the row exists.
 */
const withCounts = {
  ...base,
  bindu: "100",
  gram: "50",
  filter: "25",
  other: "5",
  bag: "10",
  outputWarehouseId: FIX.warehouseId,
};

async function setRates(bindu: number, gram = 0, filter = 0, other = 0): Promise<void> {
  await prisma.appSetting.update({
    where: { id: "singleton" },
    data: {
      binduBiriPerPacket: bindu,
      gramBiriPerPacket: gram,
      filterBiriPerPacket: filter,
      otherBiriPerPacket: other,
    },
  });
}

const balance = async (): Promise<number> => {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : Number.NaN;
};

describe("createPackagingAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createPackagingAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without packaging.entry", async () => {
    actAs("no-such-user"); // no roles -> no permissions
    await expect(createPackagingAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("stores the entry and redirects to the list with msg=created", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=created`);
    const rows = await prisma.packagingEntry.findMany();
    expect(rows).toHaveLength(1);
    // The dialog no longer posts brand counts or bags - the register columns
    // stay 0 on a new row until the brand split exists.
    expect(Number(rows[0].totalPic)).toBe(0);
    expect(Number(rows[0].bag)).toBe(0);
    expect(Number(rows[0].balance)).toBe(300); // 0 + 500 − 200
    expect(rows[0].enteredById).toBe(FIX.userId);
  });

  it("parses BENGALI digits typed into the form", async () => {
    await createPackagingAction(
      form({
        ...base,
        bindu: "১০০",
        gram: "৫০",
        filter: "২৫",
        other: "০",
        work: "৫০০",
        payAmount: "২০০",
        outputWarehouseId: FIX.warehouseId,
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=created`);
    const rows = await prisma.packagingEntry.findMany();
    expect(Number(rows[0].totalPic)).toBe(175); // 100+50+25+0
    expect(Number(rows[0].work)).toBe(500);
    expect(Number(rows[0].balance)).toBe(300);
  });

  it("rejects an unparseable date with err=date", async () => {
    await createPackagingAction(form({ ...base, entryDate: "not-a-date" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${back}&err=date`);
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("rejects a negative quantity with err=qty", async () => {
    await createPackagingAction(form({ ...base, work: "-10" })).catch(() => undefined);
    expect(lastRedirect()).toBe(`${back}&err=qty`);
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("rejects a duplicate day with err=date", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);
    await createPackagingAction(form({ ...base, work: "999" })).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&err=date`);
    expect(await prisma.packagingEntry.count()).toBe(1); // first one survived
  });
});

describe("createPackagingAction with a money-only row posts no stock", () => {
  it("snapshots the rates and posts NO movement", async () => {
    await setRates(2);
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });

    await createPackagingAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=created`);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});
    expect(Number(entry.rateBindu)).toBe(2); // snapshot, not the current rate

    const movements = await prisma.stockMovement.findMany({
      where: { refType: "packaging_entry", refId: entry.id },
    });
    expect(movements).toHaveLength(0);
    expect(await balance()).toBe(1000); // untouched
  });

  it("ignores legacy source fields a stale client might still post", async () => {
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });

    await createPackagingAction(
      form({
        ...base,
        src_count: "1",
        src_item_0: FIX.itemId,
        src_wh_0: FIX.warehouseId,
        src_qty_0: "200",
        outputWarehouseId: FIX.warehouseId,
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=created`);
    expect(await prisma.packagingEntry.count()).toBe(1);
    // Scoped to THIS entry: stock_movements is append-only, so earlier runs'
    // packaging_entry rows are still in the table.
    const entry = await prisma.packagingEntry.findFirstOrThrow({});
    expect(
      await prisma.stockMovement.count({ where: { refType: "packaging_entry", refId: entry.id } }),
    ).toBe(0);
    expect(await balance()).toBe(1000);
  });
});

describe("createPackagingAction posts the packaged product", () => {
  /** Counts + the warehouse they land in: what create mode now posts. */
  const counted = { ...withCounts, outputWarehouseId: FIX.warehouseId };

  it("posts one from_packaging line per counted brand under its mapped item", async () => {
    await createPackagingAction(form(counted)).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=created`);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});
    const moves = await prisma.stockMovement.findMany({
      where: { refType: "packaging_entry", refId: entry.id },
      orderBy: { quantity: "asc" },
    });
    // withCounts is bindu 100 / gram 50 / filter 25 / other 5 -> four lines.
    expect(moves).toHaveLength(4);
    expect(moves.every((m) => m.kind === "from_packaging")).toBe(true);
    expect(moves.map((m) => Number(m.quantity))).toEqual([5, 25, 50, 100]);
    // Every brand maps to the fixture item, so the balance takes the sum.
    expect(await balance()).toBe(180);
    expect(Number((await prisma.packagingEntry.findFirstOrThrow({})).totalPic)).toBe(180);
  });

  it("falls back to the packet item for a brand with no mapping", async () => {
    await prisma.appSetting.update({
      where: { id: "singleton" },
      data: { binduItemId: null, packagingOutputItemId: FIX.itemId2 },
    });

    await createPackagingAction(
      form({ ...base, bindu: "7", outputWarehouseId: FIX.warehouseId }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=created`);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});
    const moves = await prisma.stockMovement.findMany({
      where: { refType: "packaging_entry", refId: entry.id },
    });
    expect(moves).toHaveLength(1);
    expect(moves[0].stockItemId).toBe(FIX.itemId2); // the single packet item
    expect(Number(moves[0].quantity)).toBe(7);
  });

  it("refuses counts with no output warehouse (err=output) and writes nothing", async () => {
    await createPackagingAction(form({ ...base, bindu: "10" })).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&err=output`);
    expect(await prisma.packagingEntry.count()).toBe(0);
    expect(await balance()).toBe(0);
  });

  it("refuses a counted brand with no mapping at all (err=conversion)", async () => {
    await prisma.appSetting.update({
      where: { id: "singleton" },
      data: {
        binduItemId: null,
        gramItemId: null,
        filterItemId: null,
        otherItemId: null,
        packagingOutputItemId: null,
      },
    });

    await createPackagingAction(
      form({ ...base, bindu: "10", outputWarehouseId: FIX.warehouseId }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&err=conversion`);
    expect(await prisma.packagingEntry.count()).toBe(0);
    expect(await balance()).toBe(0);
  });
});

describe("correctPackagingAction", () => {
  it("refuses a user without data.correct (admin-only, PLAN M10)", async () => {
    const created = await createPackagingAction(form(withCounts)).catch(() => undefined);
    expect(created).toBeUndefined();
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    actAs("no-such-user");
    await expect(
      correctPackagingAction(form({ id: entry.id, ...withCounts, work: "900" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });

    const after = await prisma.packagingEntry.findFirstOrThrow({ where: { id: entry.id } });
    expect(Number(after.work)).toBe(500); // unchanged
  });

  it("rejects an empty id with err=qty", async () => {
    await correctPackagingAction(form({ ...withCounts, id: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe(`${back}&err=qty`);
  });

  it("applies the correction and redirects with msg=corrected", async () => {
    await createPackagingAction(form(withCounts)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...withCounts, bindu: "200", work: "700" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${back}&msg=corrected`);
    const after = await prisma.packagingEntry.findFirstOrThrow({ where: { id: entry.id } });
    expect(Number(after.bindu)).toBe(200);
    expect(Number(after.totalPic)).toBe(280); // 200+50+25+5 recomputed
    expect(Number(after.balance)).toBe(500); // 0 + 700 − 200

    const audit = await prisma.auditLog.findFirst({
      where: { action: "packaging_entry_corrected", entityId: entry.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
  });

  it("maps a bad date to err=date, staying IN edit mode", async () => {
    await createPackagingAction(form(withCounts)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...withCounts, entryDate: "nonsense" }),
    ).catch(() => undefined);

    // The id rides on the error redirect so a failed correction keeps the
    // form prefilled; a success lands on returnTo, which never carries it.
    expect(lastRedirect()).toBe(`${back}&err=date&edit=${entry.id}`);
  });
});
