import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  ItemError,
  countActiveItems,
  countLowStockItems,
  createItem,
  getRateHistory,
  listItems,
  listLowStockItems,
  updateItem,
} from "@/server/stock/items";

import { FIX, UOM, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for stock items + rate history (PLAN §5.2).
 *
 * Rate history is the audit trail for consumptionPerPic: every change must
 * append an effective-dated row, because the register's খরচ formula reads the
 * rate that was in force at the time.
 */

const PREFIX = "SVC-IT-";
/** Codes createItem mints when the caller (the app) omits one. */
const MINTED = "ITM-";

beforeAll(seedFixtures);
beforeEach(async () => {
  // Test items carry no append-only references (no movements are created
  // here), so they can be cleared between tests. FIX.itemId cannot - see
  // test/service-fixtures.ts. Balances go first: StockBalance restricts the
  // item delete, and the low-stock tests write balance rows directly (a
  // movement would be append-only and leave the item undeletable).
  await prisma.stockBalance.deleteMany({ where: { stockItem: { code: { startsWith: PREFIX } } } });
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: PREFIX } } });
  await prisma.stockBalance.deleteMany({ where: { stockItem: { code: { startsWith: MINTED } } } });
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: MINTED } } });
});

// Also after the last test: a leftover raw with a rate is picked up by
// footerMaterials' fallback in a LATER suite and changes its material count.
afterAll(async () => {
  await prisma.stockBalance.deleteMany({ where: { stockItem: { code: { startsWith: PREFIX } } } });
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: PREFIX } } });
  await prisma.stockBalance.deleteMany({ where: { stockItem: { code: { startsWith: MINTED } } } });
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: MINTED } } });
});

let seq = 0;
const nextCode = () => `${PREFIX}${++seq}`;

function item(overrides: Partial<Parameters<typeof createItem>[0]> = {}) {
  return {
    code: nextCode(),
    nameBn: "পরীক্ষামূলক",
    nameEn: "Test Item",
    uomId: UOM.gram,
    kind: "raw" as const,
    actorId: FIX.userId,
    ...overrides,
  };
}

describe("createItem", () => {
  it("creates the item and records the initial rate in history", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.44, reorderLevel: 500 }));

    expect(created.code).toMatch(/^SVC-IT-/);
    expect(Number(created.consumptionPerPic)).toBe(0.44);
    expect(Number(created.reorderLevel)).toBe(500);

    const history = await getRateHistory(created.id);
    expect(history).toHaveLength(1);
    expect(Number(history[0].consumptionPerPic)).toBe(0.44);
    expect(history[0].createdBy?.name).toBe("Service Fixture");
  });

  it("records no rate row when no rate is given", async () => {
    const created = await createItem(item());
    expect(created.consumptionPerPic).toBeNull();
    expect(await getRateHistory(created.id)).toHaveLength(0);
  });

  it("mints the next free ITM-### when no code is given", async () => {
    // The dialog no longer collects a code (client request 2026-12-22), so
    // this is the path every real create takes.
    const a = await createItem(item({ code: undefined }));
    const b = await createItem(item({ code: undefined }));

    expect(a.code).toMatch(/^ITM-\d{3,}$/);
    expect(b.code).toMatch(/^ITM-\d{3,}$/);
    // Consecutive, not merely different: it is max + 1, never a count.
    const n = (code: string) => Number(code.slice("ITM-".length));
    expect(n(b.code)).toBe(n(a.code) + 1);
  });

  it("rejects a duplicate code", async () => {
    const code = nextCode();
    await createItem(item({ code }));
    await expect(createItem(item({ code }))).rejects.toBeInstanceOf(ItemError);
    await expect(createItem(item({ code }))).rejects.toMatchObject({ code: "duplicate" });
  });

  it("rejects an unknown UoM", async () => {
    await expect(createItem(item({ uomId: "no-such-uom" }))).rejects.toMatchObject({
      code: "bad_uom",
    });
  });

  it("rejects a negative rate", async () => {
    await expect(
      createItem(item({ consumptionPerPic: -1 })),
    ).rejects.toMatchObject({ code: "bad_rate" });
    // and the zero case is allowed (rate is optional, not required-positive)
    await expect(createItem(item({ consumptionPerPic: 0 }))).resolves.toBeDefined();
  });

  it("writes an audit row", async () => {
    const created = await createItem(item());
    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_item_created", entityId: created.id },
    });
    expect(audit).not.toBeNull();
    expect(audit?.after).toMatchObject({ code: created.code });
  });
});

describe("updateItem", () => {
  it("rejects an unknown item", async () => {
    await expect(updateItem({ id: "no-such-item", nameEn: "x" })).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("rejects a negative rate", async () => {
    const created = await createItem(item());
    await expect(updateItem({ id: created.id, consumptionPerPic: -0.5 })).rejects.toMatchObject({
      code: "bad_rate",
    });
  });

  it("appends a history row when the rate changes", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.44 }));
    await updateItem({ id: created.id, consumptionPerPic: 0.5, actorId: FIX.userId });

    const history = await getRateHistory(created.id);
    expect(history.map((h) => Number(h.consumptionPerPic))).toEqual([0.5, 0.44]);
  });

  it("appends no row when the rate is unchanged", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.44 }));
    await updateItem({ id: created.id, consumptionPerPic: 0.44, actorId: FIX.userId });
    expect(await getRateHistory(created.id)).toHaveLength(1);
  });

  it("clears the rate without inventing a history row", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.44 }));
    const updated = await updateItem({ id: created.id, consumptionPerPic: null });
    expect(updated.consumptionPerPic).toBeNull();
    // The old row remains: history is append-only by convention.
    expect(await getRateHistory(created.id)).toHaveLength(1);
  });

  it("renames and deactivates", async () => {
    const created = await createItem(item());
    const updated = await updateItem({
      id: created.id,
      nameEn: "Renamed",
      isActive: false,
    });
    expect(updated.nameEn).toBe("Renamed");
    expect(updated.isActive).toBe(false);
  });

  it("writes an audit row carrying the rate delta", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.44 }));
    await updateItem({ id: created.id, consumptionPerPic: 0.6, actorId: FIX.userId });

    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_item_updated", entityId: created.id },
    });
    // `before`/`after` are Json columns, so narrow them before reading.
    const before = audit?.before as { consumptionPerPic?: string | number } | null;
    const after = audit?.after as { consumptionPerPic?: string | number; rateChanged?: boolean } | null;
    // before holds a Prisma Decimal (serialised to a string); after holds the
    // plain number we passed in.
    expect(Number(before?.consumptionPerPic)).toBe(0.44);
    expect(Number(after?.consumptionPerPic)).toBe(0.6);
    expect(after?.rateChanged).toBe(true);
  });
});

describe("listItems", () => {
  it("hides inactive items unless asked", async () => {
    const active = await createItem(item());
    const inactiveItem = await createItem(item());
    await updateItem({ id: inactiveItem.id, isActive: false });

    const visible = await listItems();
    const ids = visible.map((i) => i.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(inactiveItem.id);

    const all = await listItems({ includeInactive: true });
    expect(all.map((i) => i.id)).toContain(inactiveItem.id);
  });

  it("joins the UoM and the most recent rates", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.44 }));
    await updateItem({ id: created.id, consumptionPerPic: 0.5 });

    const all = await listItems();
    const mine = all.find((i) => i.id === created.id);
    expect(mine!.uom.code).toBe("gram");
    expect(mine!.rates.length).toBeGreaterThanOrEqual(1);
    expect(Number(mine!.rates[0].consumptionPerPic)).toBe(0.5);
  });
});

describe("getRateHistory", () => {
  it("returns newest first, capped at 50", async () => {
    const created = await createItem(item({ consumptionPerPic: 0.1 }));
    for (const rate of [0.2, 0.3, 0.4]) {
      await updateItem({ id: created.id, consumptionPerPic: rate, actorId: FIX.userId });
    }

    const history = await getRateHistory(created.id);
    expect(history).toHaveLength(4);
    expect(history.map((h) => Number(h.consumptionPerPic))).toEqual([0.4, 0.3, 0.2, 0.1]);
    expect(history[0].createdBy?.name).toBe("Service Fixture");
  });

  it("returns nothing for an item with no history", async () => {
    expect(await getRateHistory("no-such-item")).toEqual([]);
  });
});

describe("countActiveItems", () => {
  it("counts active items and ignores deactivated ones", async () => {
    const before = await countActiveItems();
    const created = await createItem(item());
    expect(await countActiveItems()).toBe(before + 1);

    await updateItem({ id: created.id, isActive: false });
    expect(await countActiveItems()).toBe(before);
  });
});

describe("blend recipe requirement", () => {
  const RCP_PREFIX = "SVC-IT-RCP-";
  let rcpSeq = 0;

  /** Direct recipe row: the recipe SERVICE has its own suite; this only
   *  needs a real id + status for the item side of the contract. */
  async function makeRecipe(status: "draft" | "active" | "archived" = "draft") {
    return prisma.recipe.create({
      data: {
        code: `${RCP_PREFIX}${++rcpSeq}`,
        nameBn: "পরীক্ষামূলক রেসিপি",
        nameEn: "Test Blend Recipe",
        status,
        outputStockItemId: FIX.itemId2,
      },
    });
  }

  // Outer beforeEach has already removed this suite's items; recipes go next
  // (deleting a recipe would SetNull an item, and the items are gone anyway).
  beforeEach(async () => {
    await prisma.recipe.deleteMany({ where: { code: { startsWith: RCP_PREFIX } } });
  });

  it("rejects creating a blend item with no recipe", async () => {
    await expect(createItem(item({ kind: "blend" }))).rejects.toMatchObject({
      code: "bad_recipe",
    });
    // Rejected BEFORE the transaction: nothing half-written to clean up.
    expect(await prisma.stockItem.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects an unknown or archived recipe", async () => {
    await expect(
      createItem(item({ kind: "blend", recipeId: "no-such-recipe" })),
    ).rejects.toMatchObject({ code: "bad_recipe" });

    const archived = await makeRecipe("archived");
    await expect(
      createItem(item({ kind: "blend", recipeId: archived.id })),
    ).rejects.toMatchObject({ code: "bad_recipe" });
  });

  it("accepts a draft or active recipe and stores it", async () => {
    const draft = await makeRecipe("draft");
    const created = await createItem(item({ kind: "blend", recipeId: draft.id }));
    expect(created.recipeId).toBe(draft.id);

    const active = await makeRecipe("active");
    const second = await createItem(item({ kind: "blend", recipeId: active.id }));
    expect(second.recipeId).toBe(active.id);
  });

  it("stores no recipe for a non-blend kind, whatever was submitted", async () => {
    const recipe = await makeRecipe();
    const created = await createItem(item({ kind: "raw", recipeId: recipe.id }));
    expect(created.recipeId).toBeNull();
  });

  it("carries the recipe on the create audit row", async () => {
    const recipe = await makeRecipe();
    const created = await createItem(item({ kind: "blend", recipeId: recipe.id }));

    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_item_created", entityId: created.id },
    });
    expect((audit?.after as { recipeId?: string }).recipeId).toBe(recipe.id);
  });

  it("refuses to clear the recipe off a blend item", async () => {
    const recipe = await makeRecipe();
    const created = await createItem(item({ kind: "blend", recipeId: recipe.id }));

    await expect(updateItem({ id: created.id, recipeId: null })).rejects.toMatchObject({
      code: "bad_recipe",
    });
    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: created.id } });
    expect(after.recipeId).toBe(recipe.id);
  });

  it("moves a blend item to a new recipe and logs the change", async () => {
    const first = await makeRecipe();
    const second = await makeRecipe();
    const created = await createItem(item({ kind: "blend", recipeId: first.id }));

    await updateItem({ id: created.id, recipeId: second.id, actorId: FIX.userId });

    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: created.id } });
    expect(after.recipeId).toBe(second.id);

    const history = await prisma.auditLog.findMany({
      where: { action: "stock_item_recipe_changed", entityId: created.id },
    });
    expect(history).toHaveLength(1);
    const before = history[0].before as { recipeCode?: string | null } | null;
    const changed = history[0].after as { recipeCode?: string | null } | null;
    // Both sides carry the recipe CODE, not just the id: the old blend
    // definition stays readable even if that recipe is later deleted.
    expect(before?.recipeCode).toBe(first.code);
    expect(changed?.recipeCode).toBe(second.code);
  });

  it("leaves the recipe untouched when the update does not submit one", async () => {
    const recipe = await makeRecipe();
    const created = await createItem(item({ kind: "blend", recipeId: recipe.id }));

    await updateItem({ id: created.id, nameEn: "Renamed", actorId: FIX.userId });

    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: created.id } });
    expect(after.recipeId).toBe(recipe.id);
    expect(
      await prisma.auditLog.count({
        where: { action: "stock_item_recipe_changed", entityId: created.id },
      }),
    ).toBe(0);
  });
});

/**
 * The dashboard's "Items at/below reorder level" KPI. The point of these
 * cases is the one a JOIN gets wrong: an item that has never had a balance
 * row is stock 0, not stock that doesn't exist.
 */
describe("countLowStockItems", () => {
  it("counts a new item with a reorder level and no balance row yet", async () => {
    const before = await countLowStockItems();
    await createItem(item({ reorderLevel: 100 }));
    expect(await countLowStockItems()).toBe(before + 1);
  });

  it("ignores an item without a reorder level", async () => {
    const before = await countLowStockItems();
    await createItem(item());
    expect(await countLowStockItems()).toBe(before);
  });

  it("drops the item once its balance rises above the level", async () => {
    const before = await countLowStockItems();
    const created = await createItem(item({ reorderLevel: 100 }));
    expect(await countLowStockItems()).toBe(before + 1);

    await prisma.stockBalance.create({
      data: { stockItemId: created.id, warehouseId: FIX.warehouseId, quantity: 500 },
    });
    expect(await countLowStockItems()).toBe(before);
  });

  it("keeps the item while its balance sits exactly at the level", async () => {
    const before = await countLowStockItems();
    const created = await createItem(item({ reorderLevel: 100 }));
    await prisma.stockBalance.create({
      data: { stockItemId: created.id, warehouseId: FIX.warehouseId, quantity: 100 },
    });
    expect(await countLowStockItems()).toBe(before + 1);
  });

  it("ignores an item that has been deactivated", async () => {
    const before = await countLowStockItems();
    const created = await createItem(item({ reorderLevel: 100 }));
    expect(await countLowStockItems()).toBe(before + 1);

    await updateItem({ id: created.id, isActive: false });
    expect(await countLowStockItems()).toBe(before);
  });

  it("ignores an item that has been soft-deleted", async () => {
    const before = await countLowStockItems();
    const created = await createItem(item({ reorderLevel: 100 }));
    expect(await countLowStockItems()).toBe(before + 1);

    await prisma.stockItem.update({ where: { id: created.id }, data: { deletedAt: new Date() } });
    expect(await countLowStockItems()).toBe(before);
  });
});

/**
 * The list behind that count, feeding the dashboard's "Needs attention"
 * panel. The two things a raw query gets wrong are pinned here: DECIMAL
 * columns coming back as strings (JSX would print "10" vs 10 differently
 * but arithmetic/rendering would break), and the worst item not being first.
 */
describe("listLowStockItems", () => {
  it("orders the worst gap first and exposes plain numbers", async () => {
    const low = await createItem(item({ reorderLevel: 100 }));
    const worse = await createItem(item({ reorderLevel: 100 }));
    await prisma.stockBalance.create({
      data: { stockItemId: low.id, warehouseId: FIX.warehouseId, quantity: 90 },
    });
    await prisma.stockBalance.create({
      data: { stockItemId: worse.id, warehouseId: FIX.warehouseId, quantity: 10 },
    });

    const rows = await listLowStockItems();
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(low.id);
    expect(ids).toContain(worse.id);
    expect(ids.indexOf(worse.id)).toBeLessThan(ids.indexOf(low.id));

    const worst = rows.find((r) => r.id === worse.id)!;
    expect(worst.qty).toBe(10);
    expect(worst.reorderLevel).toBe(100);
    expect(worst.nameEn).toBe("Test Item");
    expect(worst.code).toMatch(/^SVC-IT-/);
  });

  it("treats an item with no balance row as zero stock", async () => {
    const created = await createItem(item({ reorderLevel: 50 }));
    const mine = (await listLowStockItems()).find((r) => r.id === created.id);
    expect(mine?.qty).toBe(0);
    expect(mine?.reorderLevel).toBe(50);
  });

  it("leaves an item that rose back above its level out of the list", async () => {
    const created = await createItem(item({ reorderLevel: 100 }));
    await prisma.stockBalance.create({
      data: { stockItemId: created.id, warehouseId: FIX.warehouseId, quantity: 500 },
    });
    const ids = (await listLowStockItems()).map((r) => r.id);
    expect(ids).not.toContain(created.id);
  });

  it("caps the list at `take`", async () => {
    await createItem(item({ reorderLevel: 100 }));
    expect(await listLowStockItems(1)).toHaveLength(1);
  });
});
