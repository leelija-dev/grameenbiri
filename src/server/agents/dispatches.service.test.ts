import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  DispatchError,
  createDispatch,
  listDispatches,
  recordMaterialReturn,
} from "@/server/agents/dispatches";
import { createMovement } from "@/server/stock/movements";

import { FIX, UOM, cleanFixtures, resetBalances, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for agent dispatches (PLAN §5.4 / M6).
 *
 * The formal warehouse -> agent layer: an outflow that must be all-or-nothing
 * across several items, and material returns that walk the dispatch status
 * open -> partial -> closed.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  await resetBalances();
  // Dispatch rows are not append-only; the movements they caused are.
  await prisma.agentDispatchItem.deleteMany({});
  await prisma.agentDispatch.deleteMany({});
});

afterAll(cleanFixtures);

async function balance(itemId: string = FIX.itemId): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

async function stock(qty: number): Promise<void> {
  await createMovement({
    kind: "purchase",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    lines: [{ uomId: UOM.gram, qty }],
    enteredById: FIX.userId,
  });
}

function input(items: { stockItemId: string; qty: number }[], note?: string) {
  return {
    agentId: FIX.agentId,
    warehouseId: FIX.warehouseId,
    items,
    actorId: FIX.userId,
    note: note ?? null,
  };
}

describe("createDispatch validation", () => {
  it("rejects an empty item list", async () => {
    await expect(createDispatch(input([]))).rejects.toMatchObject({ code: "bad_qty" });
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])("rejects qty %s", async (qty) => {
    await expect(
      createDispatch(input([{ stockItemId: FIX.itemId, qty }])),
    ).rejects.toBeInstanceOf(DispatchError);
  });

  it("rejects an unknown agent", async () => {
    await expect(
      createDispatch({ ...input([{ stockItemId: FIX.itemId, qty: 10 }]), agentId: "no-such" }),
    ).rejects.toMatchObject({ code: "missing" });
  });
});

describe("createDispatch happy path", () => {
  it("moves stock out and stamps the movements with the dispatch id", async () => {
    await stock(1000);

    const { dispatchId } = await createDispatch(
      input([{ stockItemId: FIX.itemId, qty: 400 }], "to AG-01"),
    );

    expect(await balance()).toBe(600);

    const rows = await prisma.stockMovement.findMany({
      where: { refType: "agent_dispatch", refId: dispatchId },
    });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].quantity)).toBe(400);
    expect(rows[0].kind).toBe("to_agent");

    const items = await prisma.agentDispatchItem.findMany({ where: { dispatchId } });
    expect(items).toHaveLength(1);
    expect(Number(items[0].qtySent)).toBe(400);
    expect(Number(items[0].qtyReturned)).toBe(0);
  });

  it("records every item of a multi-item dispatch", async () => {
    await stock(1000);

    const { dispatchId } = await createDispatch(
      input([
        { stockItemId: FIX.itemId, qty: 400 },
        { stockItemId: FIX.itemId, qty: 250 },
      ]),
    );

    expect(await balance()).toBe(350); // 1000 − 650
    const items = await prisma.agentDispatchItem.findMany({ where: { dispatchId } });
    expect(items.map((i) => Number(i.qtySent)).sort((a, b) => a - b)).toEqual([250, 400]);
  });

  it("writes an audit row listing the dispatched items", async () => {
    await stock(500);
    const { dispatchId } = await createDispatch(
      input([{ stockItemId: FIX.itemId, qty: 500 }]),
    );

    const audit = await prisma.auditLog.findFirst({
      where: { action: "agent_dispatch_created", entityId: dispatchId },
    });
    expect(audit).not.toBeNull();
    const after = audit?.after as { agent: string; items: { item: string; qty: number }[] };
    expect(after.agent).toBe(FIX.agentCode);
    expect(after.items).toEqual([{ item: FIX.itemCode, qty: 500 }]);
  });

  it("is all-or-nothing: a failing item rolls back the whole dispatch", async () => {
    await stock(1000); // enough for item 1, nothing for item 2
    const dispatchesBefore = await prisma.agentDispatch.count();
    const movementsBefore = await prisma.stockMovement.count({
      where: { refType: "agent_dispatch" },
    });

    await expect(
      createDispatch(
        input([
          { stockItemId: FIX.itemId, qty: 400 }, // would succeed
          { stockItemId: FIX.itemId2, qty: 100 }, // no stock at all
        ]),
      ),
    ).rejects.toMatchObject({ code: "insufficient" });

    // The dispatch row, the dispatch items and item 1's movement all rolled
    // back together - no half-dispatched state. stock_movement is append-only,
    // so an unchanged count proves nothing was committed.
    expect(await prisma.agentDispatch.count()).toBe(dispatchesBefore);
    expect(
      await prisma.stockMovement.count({ where: { refType: "agent_dispatch" } }),
    ).toBe(movementsBefore);
    expect(await balance()).toBe(1000);
    expect(await balance(FIX.itemId2)).toBe(0);
  });
});

describe("recordMaterialReturn", () => {
  async function dispatchOne(qty: number): Promise<string> {
    await stock(qty);
    const { dispatchId } = await createDispatch(input([{ stockItemId: FIX.itemId, qty }]));
    return dispatchId;
  }

  it("rejects a non-positive or non-finite quantity", async () => {
    const dispatchId = await dispatchOne(100);
    for (const qty of [0, -1, Number.NaN]) {
      await expect(
        recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty, actorId: FIX.userId }),
      ).rejects.toMatchObject({ code: "bad_qty" });
    }
  });

  it("rejects an unknown dispatch", async () => {
    await expect(
      recordMaterialReturn({ dispatchId: "nope", stockItemId: FIX.itemId, qty: 1 }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  it("rejects an item that is not part of the dispatch", async () => {
    const dispatchId = await dispatchOne(100);
    await expect(
      recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId2, qty: 10, actorId: FIX.userId }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  it("rejects returning more than was sent", async () => {
    const dispatchId = await dispatchOne(1000);
    await expect(
      recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty: 1001, actorId: FIX.userId }),
    ).rejects.toMatchObject({ code: "already_returned" });
  });

  it("walks open -> partial -> closed and restores the balance", async () => {
    const dispatchId = await dispatchOne(1000); // stocks 1000, then dispatches it
    expect(await balance()).toBe(0); // everything dispatched

    const first = await recordMaterialReturn({
      dispatchId,
      stockItemId: FIX.itemId,
      qty: 400,
      actorId: FIX.userId,
    });
    expect(first.status).toBe("partial");
    expect(await balance()).toBe(400);

    const second = await recordMaterialReturn({
      dispatchId,
      stockItemId: FIX.itemId,
      qty: 600,
      actorId: FIX.userId,
    });
    expect(second.status).toBe("closed");
    expect(await balance()).toBe(1000); // fully back in the warehouse
  });

  it("refuses further returns once closed", async () => {
    const dispatchId = await dispatchOne(100);
    await recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty: 100 });

    await expect(
      recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty: 1, actorId: FIX.userId }),
    ).rejects.toMatchObject({ code: "not_open" });
  });

  it("accumulates qtyReturned across partial returns", async () => {
    const dispatchId = await dispatchOne(500);
    await recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty: 100 });
    await recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty: 150 });

    const item = await prisma.agentDispatchItem.findFirst({
      where: { dispatchId, stockItemId: FIX.itemId },
    });
    expect(Number(item!.qtyReturned)).toBe(250);
    expect(item!.returnDate).not.toBeNull();
  });

  it("audits each return with the resulting status", async () => {
    const dispatchId = await dispatchOne(100);
    await recordMaterialReturn({ dispatchId, stockItemId: FIX.itemId, qty: 100, actorId: FIX.userId });

    const audit = await prisma.auditLog.findFirst({
      where: { action: "agent_material_returned", entityId: dispatchId },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ qty: 100, status: "closed" });
    expect(audit?.accountId).toBe(FIX.userId);
  });
});

describe("listDispatches", () => {
  it("filters by agent, honours take, and joins items", async () => {
    await stock(600);
    const { dispatchId } = await createDispatch(
      input([
        { stockItemId: FIX.itemId, qty: 400 },
        { stockItemId: FIX.itemId, qty: 200 },
      ]),
    );

    const forAgent = await listDispatches(FIX.agentId);
    const mine = forAgent.find((d) => d.id === dispatchId);
    expect(mine).toBeDefined();
    expect(mine!.agent.code).toBe(FIX.agentCode);
    expect(mine!.items).toHaveLength(2);
    expect(mine!.items[0].stockItem.code).toBe(FIX.itemCode);
    expect(mine!.items[0].stockItem.uom.code).toBe("gram");

    expect(await listDispatches("no-such-agent")).toEqual([]);
    expect((await listDispatches(undefined, 1)).length).toBeLessThanOrEqual(1);
  });
});
