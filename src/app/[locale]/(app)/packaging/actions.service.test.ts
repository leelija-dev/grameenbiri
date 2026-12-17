import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { correctPackagingAction, createPackagingAction } from "./actions";

/**
 * Tests for the packaging SERVER ACTIONS (PLAN M7 + packaging <-> stock).
 *
 * Actions report success and failure purely through `redirect()` targets, so
 * that is what these assert on - alongside the real permission check and the
 * real database write, neither of which is mocked (see vitest.setup.ts).
 *
 * The Bengali-digit case is the P8 requirement end to end: the browser sends
 * raw text because HTML type=number cannot hold ০-৯, and the action must turn
 * "৭" into 7 rather than NaN.
 *
 * Stock half: a packaging entry is also a stock transaction - the source
 * lines take finished biri OUT (to_packaging) and their total comes back IN
 * (from_packaging) under the configured packet item, both linked to the
 * entry. No brand split is recorded, so the IN side is ONE line. The packet
 * item lives in AppSetting, so these tests set it explicitly and restore the
 * fixture default after.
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

/** What the CREATE dialog posts: money + stock sources, no brand counts. */
const base = {
  entryDate: "2026-12-01",
  work: "500",
  payDate: "",
  payAmount: "200",
  remarks: "",
  outputWarehouseId: FIX.warehouseId,
  src_count: "0",
};

/**
 * What the CORRECTION dialog posts: it still carries the stored counts and
 * bag as read-only fields, so the action never sees a missing one (a missing
 * count would parse to NaN and poison totalPic).
 */
const withCounts = {
  ...base,
  bindu: "100",
  gram: "50",
  filter: "25",
  other: "5",
  bag: "10",
};

/** One source row asking for `qty` of the fixture item in the fixture warehouse. */
function withSource(qty: string): Record<string, string> {
  return {
    src_count: "1",
    src_item_0: FIX.itemId,
    src_wh_0: FIX.warehouseId,
    src_qty_0: qty,
  };
}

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

    expect(lastRedirect()).toBe("/packaging?msg=created");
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
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    const rows = await prisma.packagingEntry.findMany();
    expect(Number(rows[0].totalPic)).toBe(175); // 100+50+25+0
    expect(Number(rows[0].work)).toBe(500);
    expect(Number(rows[0].balance)).toBe(300);
  });

  it("rejects an unparseable date with err=date", async () => {
    await createPackagingAction(form({ ...base, entryDate: "not-a-date" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/packaging?err=date");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("rejects a negative quantity with err=qty", async () => {
    await createPackagingAction(form({ ...base, work: "-10" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/packaging?err=qty");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("rejects a duplicate day with err=date", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);
    await createPackagingAction(form({ ...base, work: "999" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=date");
    expect(await prisma.packagingEntry.count()).toBe(1); // first one survived
  });
});

describe("createPackagingAction - stock draw", () => {
  it("posts the OUT lines and ONE IN line for the whole draw, and snapshots the rates used", async () => {
    await setRates(2); // rates are snapshotted on the row even though nothing multiplies by them
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });

    await createPackagingAction(form({ ...base, ...withSource("200") })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    const entry = await prisma.packagingEntry.findFirstOrThrow({});
    expect(Number(entry.rateBindu)).toBe(2); // snapshot, not the current rate

    const movements = await prisma.stockMovement.findMany({
      where: { refType: "packaging_entry", refId: entry.id },
    });
    const out = movements.filter((m) => m.kind === "to_packaging");
    const into = movements.filter((m) => m.kind === "from_packaging");

    // One OUT line for the draw, and ONE IN line under the packet item -
    // there is no brand split to split it into.
    expect(out).toHaveLength(1);
    expect(Number(out[0].quantity)).toBe(200);
    expect(into).toHaveLength(1);
    expect(Number(into[0].quantity)).toBe(200);
    expect(into[0].stockItemId).toBe(FIX.itemId);
    expect(movements).toHaveLength(2);

    // 1000 − 200 (biri out) + 200 (packaged back in).
    expect(await balance()).toBe(1000);
  });

  it("accepts any source total - the exact-match rule is gone", async () => {
    await setRates(2); // the old rule demanded 200 (100 bindu x 2); 150 was refused
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });

    await createPackagingAction(form({ ...base, ...withSource("150") })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    const entry = await prisma.packagingEntry.findFirstOrThrow({});
    const movements = await prisma.stockMovement.findMany({
      where: { refType: "packaging_entry", refId: entry.id },
    });
    expect(movements.filter((m) => m.kind === "to_packaging")).toHaveLength(1);
    expect(movements.filter((m) => m.kind === "from_packaging")).toHaveLength(1);
    expect(await balance()).toBe(1000); // 1000 − 150 + 150
  });

  it("parses BENGALI digits typed into a source quantity", async () => {
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });

    await createPackagingAction(form({ ...base, ...withSource("৯০") })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    // Scoped to this entry: stock_movements is append-only and older runs'
    // rows are still in the table.
    const entry = await prisma.packagingEntry.findFirstOrThrow({
      where: { entryDate: new Date("2026-12-01") },
    });
    const movements = await prisma.stockMovement.findMany({
      where: { kind: "to_packaging", refType: "packaging_entry", refId: entry.id },
    });
    expect(movements).toHaveLength(1);
    expect(Number(movements[0].quantity)).toBe(90);
    expect(await balance()).toBe(1000); // 1000 − 90 out + 90 back in
  });

  it("refuses the whole entry when the warehouse is short", async () => {
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 50 },
    });

    await createPackagingAction(form({ ...base, ...withSource("200") })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=insufficient");
    // No half-posted day: the transaction rolled back with the movement.
    expect(await prisma.packagingEntry.count()).toBe(0);
    expect(await balance()).toBe(50);
  });

  it("refuses a draw when no packet item is configured", async () => {
    await prisma.appSetting.update({
      where: { id: "singleton" },
      data: { packagingOutputItemId: null },
    });

    // The refusal comes from the missing packet item, before any stock moves.
    await createPackagingAction(form({ ...base, ...withSource("50") })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=conversion");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("refuses a draw with no output warehouse", async () => {
    await createPackagingAction(
      form({ ...base, ...withSource("10"), outputWarehouseId: "" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=output");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("allows a money-only row (no source at all) with no output warehouse", async () => {
    const before = await prisma.stockMovement.count({ where: { refType: "packaging_entry" } });

    await createPackagingAction(form({ ...base, outputWarehouseId: "" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    expect(await prisma.packagingEntry.count()).toBe(1);
    expect(await prisma.stockMovement.count({ where: { refType: "packaging_entry" } })).toBe(before);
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
    expect(lastRedirect()).toBe("/packaging?err=qty");
  });

  it("applies the correction and redirects with msg=corrected", async () => {
    await createPackagingAction(form(withCounts)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...withCounts, bindu: "200", work: "700" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=corrected");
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

  it("maps a bad date to err=date", async () => {
    await createPackagingAction(form(withCounts)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...withCounts, entryDate: "nonsense" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=date");
  });
});
