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
 * Stock half: a packaging entry is also a stock transaction - it takes the
 * required biri OUT (to_packaging) and puts the packets back IN
 * (from_packaging), both linked to the entry. Rates come from AppSetting, so
 * these tests set them explicitly and restore the fixture default after.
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

const base = {
  entryDate: "2026-12-01",
  bindu: "100",
  gram: "50",
  filter: "25",
  other: "5",
  bag: "10",
  work: "500",
  payDate: "",
  payAmount: "200",
  remarks: "",
  // Fixture rates are 0, so nothing is required and no source row is needed;
  // the packets still land under the mapped item.
  outputWarehouseId: FIX.warehouseId,
  src_count: "0",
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
    expect(Number(rows[0].totalPic)).toBe(180); // 100+50+25+5, bag excluded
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
  it("posts the OUT and IN movements and snapshots the rates used", async () => {
    await setRates(2); // 100 bindu x 2 = 200 biri required (other rates 0)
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

    // One OUT line for the whole draw, one IN line PER BRAND (all four brand
    // columns have packets in `base`).
    expect(out).toHaveLength(1);
    expect(Number(out[0].quantity)).toBe(200);
    expect(into).toHaveLength(4);
    expect(into.map((m) => Number(m.quantity)).sort((a, b) => b - a)).toEqual([100, 50, 25, 5]);
    expect(movements).toHaveLength(5);

    // 1000 − 200 (biri out) + 180 packets (100+50+25+5, same item here)
    expect(await balance()).toBe(980);
  });

  it("refuses when the source lines do not add up to the requirement", async () => {
    await setRates(2); // required = 200, posted 150
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });
    const before = await prisma.stockMovement.count({ where: { refType: "packaging_entry" } });

    await createPackagingAction(form({ ...base, ...withSource("150") })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=source");
    expect(await prisma.packagingEntry.count()).toBe(0);
    // stock_movements is append-only, so assert nothing NEW was written.
    expect(await prisma.stockMovement.count({ where: { refType: "packaging_entry" } })).toBe(before);
    expect(await balance()).toBe(1000); // untouched
  });

  it("refuses the whole entry when the warehouse is short", async () => {
    await setRates(2); // required = 200, warehouse holds 50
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

  it("refuses when a brand with packets has no mapped output item", async () => {
    await prisma.appSetting.update({
      where: { id: "singleton" },
      data: { binduItemId: null },
    });

    // Rates are 0, so there is nothing to draw - the refusal has to come from
    // the missing output mapping, not from a source line.
    await createPackagingAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=conversion");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("refuses when packets have no output warehouse", async () => {
    await createPackagingAction(form({ ...base, outputWarehouseId: "" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=output");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("allows a money-only row (no packets) with no source at all", async () => {
    const before = await prisma.stockMovement.count({ where: { refType: "packaging_entry" } });

    await createPackagingAction(
      form({ ...base, bindu: "0", gram: "0", filter: "0", other: "0" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    expect(await prisma.packagingEntry.count()).toBe(1);
    expect(await prisma.stockMovement.count({ where: { refType: "packaging_entry" } })).toBe(before);
  });
});

describe("correctPackagingAction", () => {
  it("refuses a user without data.correct (admin-only, PLAN M10)", async () => {
    const created = await createPackagingAction(form(base)).catch(() => undefined);
    expect(created).toBeUndefined();
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    actAs("no-such-user");
    await expect(
      correctPackagingAction(form({ id: entry.id, ...base, work: "900" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });

    const after = await prisma.packagingEntry.findFirstOrThrow({ where: { id: entry.id } });
    expect(Number(after.work)).toBe(500); // unchanged
  });

  it("rejects an empty id with err=qty", async () => {
    await correctPackagingAction(form({ ...base, id: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/packaging?err=qty");
  });

  it("applies the correction and redirects with msg=corrected", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...base, bindu: "200", work: "700" }),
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
    await createPackagingAction(form(base)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...base, entryDate: "nonsense" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=date");
  });
});
