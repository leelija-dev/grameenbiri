import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  StockError,
  createMovement,
  listBalances,
  listMovements,
  prepareMovement,
  setItemStock,
  type CreateMovementInput,
} from "@/server/stock/movements";

import { FIX, UOM, cleanFixtures, resetBalances, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for stock movements (PLAN §5.2 / §6.3).
 *
 * The interesting assertions are the ones a mock could never make: that a
 * rejected outflow leaves the balance exactly as it was, that the oversell
 * floor lives in the SQL rather than in a read-then-write, and that the
 * append-only triggers reject edits.
 */

beforeAll(seedFixtures);
beforeEach(resetBalances);
afterAll(cleanFixtures);

function move(
  qty: number,
  kind: CreateMovementInput["kind"] = "purchase",
  uomId: string = UOM.gram,
): CreateMovementInput {
  return {
    kind,
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    lines: [{ uomId, qty }],
    enteredById: FIX.userId,
  };
}

async function balance(): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

describe("inflows", () => {
  it("increases the balance and appends a movement row", async () => {
    const result = await createMovement(move(1000));

    expect(result.newBalance).toBe(1000);
    expect(await balance()).toBe(1000);

    const row = await prisma.stockMovement.findUnique({ where: { id: result.movementId } });
    expect(row).not.toBeNull();
    expect(Number(row!.quantity)).toBe(1000);
    expect(row!.kind).toBe("purchase");
    expect(row!.enteredById).toBe(FIX.userId);
  });

  it("accumulates across movements", async () => {
    await createMovement(move(500, "opening"));
    const second = await createMovement(move(250));
    expect(second.newBalance).toBe(750);
  });

  it("converts mixed-UoM lines to the base unit and preserves the originals", async () => {
    // Global edge: 1 bag = 1000 gram.
    const result = await createMovement({
      ...move(0),
      lines: [
        { uomId: UOM.bag, qty: 2 },
        { uomId: UOM.gram, qty: 300 },
      ],
    });

    expect(result.newBalance).toBe(2300);

    const row = await prisma.stockMovement.findUnique({ where: { id: result.movementId } });
    expect(Number(row!.quantity)).toBe(2300);

    const original = row!.original as { uomId: string; qty: number; baseQty: number }[];
    expect(original).toHaveLength(2);
    expect(original[0]).toMatchObject({ uomId: UOM.bag, qty: 2, baseQty: 2000 });
    expect(original[1]).toMatchObject({ uomId: UOM.gram, qty: 300, baseQty: 300 });
  });

  it("stamps refType/refId at insert time (append-only: no later UPDATE)", async () => {
    const result = await createMovement({ ...move(5), refType: "dispatch", refId: "REF-99" });
    const row = await prisma.stockMovement.findUnique({ where: { id: result.movementId } });
    expect(row!.refType).toBe("dispatch");
    expect(row!.refId).toBe("REF-99");
  });

  it("writes an audit row keyed to the movement", async () => {
    const result = await createMovement(move(42));
    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_movement_created", entityId: result.movementId },
    });
    expect(audit).not.toBeNull();
    expect(audit?.after).toMatchObject({ qty: 42, balance: 42 });
  });
});

describe("outflows and the oversell guard", () => {
  it("decreases the balance", async () => {
    await createMovement(move(1000));
    const result = await createMovement(move(400, "to_agent"));
    expect(result.newBalance).toBe(600);
    expect(await balance()).toBe(600);
  });

  it("allows draining to exactly zero (the floor is >=, not >)", async () => {
    await createMovement(move(1000));
    const result = await createMovement(move(1000, "to_packaging"));
    expect(result.newBalance).toBe(0);
  });

  it("REJECTS an oversell and leaves the balance untouched", async () => {
    await createMovement(move(1000));

    await expect(createMovement(move(1001, "to_agent"))).rejects.toMatchObject({
      name: "StockError",
      code: "insufficient",
    });

    // The whole transaction rolled back - no partial decrement.
    expect(await balance()).toBe(1000);
  });

  it("rejects an adjustment that would drive the balance negative", async () => {
    await createMovement(move(100));

    await expect(createMovement(move(-101, "adjustment"))).rejects.toMatchObject({
      code: "insufficient",
    });
    expect(await balance()).toBe(100);

    // A negative adjustment within the floor is fine.
    const ok = await createMovement(move(-40, "adjustment"));
    expect(ok.newBalance).toBe(60);
  });
});

describe("validation", () => {
  it("rejects an empty line list", async () => {
    await expect(createMovement({ ...move(0), lines: [] })).rejects.toMatchObject({ code: "empty" });
  });

  it("rejects a UoM with no conversion path", async () => {
    await expect(createMovement(move(5, "purchase", FIX.orphanUomId))).rejects.toMatchObject({
      code: "no_path",
    });
    // prepareMovement validates BEFORE the transaction opens.
    await expect(prepareMovement(move(5, "purchase", FIX.orphanUomId))).rejects.toBeInstanceOf(
      StockError,
    );
  });

  it("rejects a zero-qty line (skipped as empty) and non-finite qty as bad_qty", async () => {
    // A zero line is skipped by the sum, which leaves no lines at all.
    await expect(createMovement(move(0))).rejects.toMatchObject({ code: "empty" });

    for (const qty of [Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(createMovement(move(qty))).rejects.toMatchObject({ code: "bad_qty" });
    }
    // Nothing reached the database.
    expect(await balance()).toBe(0);
  });

  it("rejects an unknown item", async () => {
    await expect(
      createMovement({ ...move(10), stockItemId: "no-such-item" }),
    ).rejects.toMatchObject({ code: "item_inactive" });
  });

  it("rejects an unknown warehouse", async () => {
    await expect(
      createMovement({ ...move(10), warehouseId: "no-such-warehouse" }),
    ).rejects.toMatchObject({ code: "warehouse_missing" });
  });

  it("rejects an unknown movement kind", async () => {
    await expect(createMovement({ ...move(10), kind: "nonsense" as never })).rejects.toThrow();
  });
});

describe("append-only enforcement (database, not application)", () => {
  it("rejects UPDATE and DELETE on stock_movement", async () => {
    const { movementId } = await createMovement(move(1));

    await expect(
      prisma.stockMovement.update({ where: { id: movementId }, data: { note: "tampered" } }),
    ).rejects.toThrow();
    await expect(prisma.stockMovement.delete({ where: { id: movementId } })).rejects.toThrow();

    const row = await prisma.stockMovement.findUnique({ where: { id: movementId } });
    expect(row).not.toBeNull();
  });
});

describe("queries", () => {
  // stock_movement is append-only, so rows from earlier runs are still there.
  // Assert on identity and ordering, never on absolute counts.
  it("filters movements by kind", async () => {
    // Stamped "now" (not a fixed past date): modern opening rows accumulate
    // every run, and the default take window would eventually crowd a
    // fixed-date row out. The newest row is always inside the window.
    const opening = await createMovement({ ...move(100, "opening"), occurredAt: new Date() });

    const rows = await listMovements({ kind: "opening", stockItemId: FIX.itemId });
    expect(rows.every((r) => r.kind === "opening")).toBe(true);
    expect(rows.some((r) => r.id === opening.movementId)).toBe(true);
  });

  it("returns newest first and honours take", async () => {
    // Scoped to from_agent: older runs stamped `purchase` rows far into the
    // future (2027) and stock_movement is append-only, so those rows are
    // permanent and would outrank anything stamped "now". from_agent has no
    // future-dated rows, so "now" is genuinely newest and the assertion is
    // deterministic rather than a tie-break on insert order. It is also an
    // INFLOW, so it does not need a balance to exist.
    const latest = await createMovement(move(50, "from_agent"));

    const rows = await listMovements({ kind: "from_agent", stockItemId: FIX.itemId, take: 2 });
    expect(rows).toHaveLength(2); // 270+ exist; take caps the window
    expect(rows[0].id).toBe(latest.movementId);
    expect(Number(rows[0].quantity)).toBe(50);
  });

  it("joins the item, warehouse and actor for display", async () => {
    // Scoped to from_agent for the same reason as the test above: the 50
    // permanent future-dated `purchase` rows would otherwise fill the whole
    // take window (they outnumber it) and crowd this row out. All from_agent
    // rows are stamped at creation time, so the newest one is this row.
    const { movementId } = await createMovement(move(10, "from_agent"));
    const rows = await listMovements({ stockItemId: FIX.itemId, kind: "from_agent", take: 50 });
    const mine = rows.find((r) => r.id === movementId);
    expect(mine).toBeDefined();
    expect(mine!.stockItem.code).toBe(FIX.itemCode);
    expect(mine!.stockItem.uom.code).toBe("gram");
    expect(mine!.warehouse.code).toBe(FIX.warehouseCode);
    expect(mine!.enteredBy?.name).toBe("Service Fixture");
  });

  it("lists the fixture item with a zero balance before any movement", async () => {
    const rows = await listBalances();
    const mine = rows.find((r) => r.stockItemId === FIX.itemId && r.warehouseId === FIX.warehouseId);
    expect(mine).toBeDefined();
    expect(mine!.itemCode).toBe(FIX.itemCode);
    expect(Number(mine!.quantity)).toBe(0);
  });

  it("reflects the live quantity in the balance matrix", async () => {
    await createMovement(move(700));
    const rows = await listBalances();
    const mine = rows.find((r) => r.stockItemId === FIX.itemId && r.warehouseId === FIX.warehouseId);
    expect(Number(mine!.quantity)).toBe(700);
    expect(mine!.uomCode).toBe("gram");
  });
});

describe("setItemStock (absolute levels from the Items-page stock modal)", () => {
  /** Balance of the fixture item in ONE warehouse (NaN = no row yet). */
  const balanceAt = async (warehouseId: string): Promise<number> => {
    const row = await prisma.stockBalance.findUnique({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId } },
    });
    return row ? Number(row.quantity) : Number.NaN;
  };

  /** How many movements a pair already has - decides opening vs adjustment. */
  const priorMoves = (warehouseId: string) =>
    prisma.stockMovement.count({ where: { stockItemId: FIX.itemId, warehouseId } });

  it("sets absolute levels for BOTH warehouses in one call", async () => {
    // stock_movement is append-only, so history survives across runs: the
    // expected kind is derived from each pair's actual history instead of
    // assuming a fresh database. `opening` fires only for a never-moved
    // pair (true on the very first run against a new database).
    const prior1 = await priorMoves(FIX.warehouseId);
    const prior2 = await priorMoves(FIX.warehouseId2);

    const { changed, movementIds } = await setItemStock({
      stockItemId: FIX.itemId,
      entries: [
        { warehouseId: FIX.warehouseId, quantity: 800 },
        { warehouseId: FIX.warehouseId2, quantity: 120 },
      ],
      enteredById: FIX.userId,
    });

    expect(changed).toBe(2);
    expect(movementIds).toHaveLength(2);
    expect(await balanceAt(FIX.warehouseId)).toBe(800);
    expect(await balanceAt(FIX.warehouseId2)).toBe(120);

    // Movement rows carry the DELTA, not the absolute target.
    const m1 = await prisma.stockMovement.findUniqueOrThrow({ where: { id: movementIds[0] } });
    const m2 = await prisma.stockMovement.findUniqueOrThrow({ where: { id: movementIds[1] } });
    expect(Number(m1.quantity)).toBe(800);
    expect(Number(m2.quantity)).toBe(120);
    expect(m1.kind).toBe(prior1 === 0 ? "opening" : "adjustment");
    expect(m2.kind).toBe(prior2 === 0 ? "opening" : "adjustment");
    expect(m1.enteredById).toBe(FIX.userId);
  });

  it("lowers with a DELTA adjustment and skips entries that did not change", async () => {
    await setItemStock({
      stockItemId: FIX.itemId,
      entries: [{ warehouseId: FIX.warehouseId, quantity: 800 }],
    });

    const down = await setItemStock({
      stockItemId: FIX.itemId,
      entries: [{ warehouseId: FIX.warehouseId, quantity: 650 }],
    });
    expect(down.changed).toBe(1);
    expect(await balanceAt(FIX.warehouseId)).toBe(650);
    const m = await prisma.stockMovement.findUniqueOrThrow({ where: { id: down.movementIds[0] } });
    expect(m.kind).toBe("adjustment"); // the pair has history after the set above
    expect(Number(m.quantity)).toBe(-150);

    // Re-saving the same numbers posts NOTHING (zero-qty movements are invalid).
    const again = await setItemStock({
      stockItemId: FIX.itemId,
      entries: [{ warehouseId: FIX.warehouseId, quantity: 650 }],
    });
    expect(again.changed).toBe(0);
    expect(again.movementIds).toEqual([]);
    expect(await balanceAt(FIX.warehouseId)).toBe(650);
  });

  it("shows the new level in the balance matrix (the /stock section)", async () => {
    await setItemStock({
      stockItemId: FIX.itemId,
      entries: [{ warehouseId: FIX.warehouseId, quantity: 640 }],
    });

    const rows = await listBalances();
    const mine = rows.find((r) => r.stockItemId === FIX.itemId && r.warehouseId === FIX.warehouseId);
    expect(Number(mine!.quantity)).toBe(640);

    // The items-page column is the total across active warehouses.
    const total = rows
      .filter((r) => r.stockItemId === FIX.itemId)
      .reduce((sum, r) => sum + Number(r.quantity), 0);
    expect(total).toBe(640);
  });

  it("rejects invalid targets without touching the balance", async () => {
    await setItemStock({
      stockItemId: FIX.itemId,
      entries: [{ warehouseId: FIX.warehouseId, quantity: 400 }],
    });

    for (const quantity of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        setItemStock({
          stockItemId: FIX.itemId,
          entries: [{ warehouseId: FIX.warehouseId, quantity }],
        }),
      ).rejects.toMatchObject({ code: "bad_qty" });
    }
    await expect(
      setItemStock({ stockItemId: FIX.itemId, entries: [] }),
    ).rejects.toMatchObject({ code: "empty" });
    expect(await balanceAt(FIX.warehouseId)).toBe(400); // untouched
  });

  it("rejects unknown items, unknown warehouses and INACTIVE warehouses", async () => {
    await expect(
      setItemStock({
        stockItemId: "no-such-item",
        entries: [{ warehouseId: FIX.warehouseId, quantity: 5 }],
      }),
    ).rejects.toMatchObject({ code: "item_inactive" });
    await expect(
      setItemStock({ stockItemId: FIX.itemId, entries: [{ warehouseId: "no-such-wh", quantity: 5 }] }),
    ).rejects.toMatchObject({ code: "warehouse_missing" });

    await prisma.warehouse.update({ where: { id: FIX.warehouseId2 }, data: { isActive: false } });
    try {
      await expect(
        setItemStock({
          stockItemId: FIX.itemId,
          entries: [{ warehouseId: FIX.warehouseId2, quantity: 5 }],
        }),
      ).rejects.toMatchObject({ code: "warehouse_missing" });
    } finally {
      await prisma.warehouse.update({ where: { id: FIX.warehouseId2 }, data: { isActive: true } });
    }
  });

  it("writes one audit row for the correction", async () => {
    await setItemStock({
      stockItemId: FIX.itemId,
      entries: [{ warehouseId: FIX.warehouseId, quantity: 999 }],
      enteredById: FIX.userId,
    });

    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_levels_set", entityId: FIX.itemId, accountId: FIX.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit?.after).toMatchObject({ item: FIX.itemCode, changed: 1 });
  });
});
