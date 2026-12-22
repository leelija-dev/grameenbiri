import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, UOM, resetBalances, seedFixtures } from "@test/service-fixtures";

import { createItemAction, setItemStockAction, updateItemAction } from "./actions";

/**
 * Stock item action tests (PLAN §5.2): create + update, the rate-history
 * side effect, and the error codes the UI maps to messages.
 *
 * Permission is `warehouse.manage` (same as the warehouses page) - an odd but
 * deliberate pairing worth pinning down so a future re-shelving is a decision.
 * setItemStockAction is the exception: it is gated by `data.correct`, the
 * admin-only correction permission.
 *
 * Since client request 2026-12-22 the create form carries no `code`: the
 * action mints the next free `ITM-###` and ignores anything posted. Rows this
 * suite creates are therefore found and torn down by the GENERATED prefix,
 * not by a test-chosen one (the action returns only a redirect).
 */

const PREFIX = "SVC-ACT-IT-"; // codes this suite still chooses itself (recipes)
const MINTED = "ITM-"; // codes createItemAction generates

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: MINTED } } });
  await prisma.recipe.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

// Teardown matters here: without it the LAST test's item survives into later
// suites, and footerMaterials' "every active raw with a rate" fallback picks
// it up - which turned a 1-material assertion in the agent-sheet suite into 2.
afterAll(async () => {
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: MINTED } } });
  await prisma.recipe.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

const base = {
  nameBn: "কাঁচা পাতা",
  nameEn: "Act Leaf",
  // Getter: UOM is only populated by seedFixtures() in beforeAll, so a plain
  // `uomId: UOM.gram` would be captured as "" at module load - before the
  // seed ran - and every create would fail validation with err=code.
  get uomId() {
    return UOM.gram;
  },
  kind: "raw",
  reorderLevel: "500",
  consumptionPerPic: "0.44",
};

/** The one item this suite has created (cleared before every test). */
const onlyMinted = () => prisma.stockItem.findFirstOrThrow({ where: { code: { startsWith: MINTED } } });
const mintedCount = () => prisma.stockItem.count({ where: { code: { startsWith: MINTED } } });

describe("createItemAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createItemAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without warehouse.manage", async () => {
    actAs("no-such-user");
    await expect(createItemAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await mintedCount()).toBe(0);
  });

  it("rejects a missing field with err=code", async () => {
    await createItemAction(form({ ...base, nameEn: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=code");
  });

  it("mints an ITM-### code - the form cannot supply one", async () => {
    // Two creates in a row: each gets the next free handle, and a `code`
    // posted by a crafted request is ignored rather than honoured.
    await createItemAction(form({ ...base, nameEn: "Act Leaf" })).catch(() => undefined);
    await createItemAction(form({ ...base, nameEn: "Act Leaf Two", code: "HIJACKED" })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/stock/items?msg=created");
    const items = await prisma.stockItem.findMany({
      where: { code: { startsWith: MINTED } },
      orderBy: { code: "asc" },
    });
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^ITM-\d{3,}$/)]),
    );
    expect(new Set(items.map((i) => i.code)).size).toBe(2);
    expect(items.some((i) => i.code === "HIJACKED")).toBe(false);
  });

  it("rejects a negative rate with err=rate", async () => {
    await createItemAction(form({ ...base, consumptionPerPic: "-1" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=rate");
    expect(await mintedCount()).toBe(0);
  });

  it("rejects a NON-NUMERIC rate with err=rate instead of a 500", async () => {
    // Number("abc") is NaN, which reached Prisma as an Invalid Decimal.
    await createItemAction(form({ ...base, consumptionPerPic: "abc" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=rate");
    expect(await mintedCount()).toBe(0);
  });

  it("rejects a NON-NUMERIC reorder level with err=rate", async () => {
    await createItemAction(form({ ...base, reorderLevel: "abc" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=rate");
    expect(await mintedCount()).toBe(0);
  });

  it("creates the item with a BENGALI rate and writes rate history", async () => {
    await createItemAction(form({ ...base, consumptionPerPic: "০.৪৪" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=created");
    const item = await onlyMinted();
    expect(Number(item.consumptionPerPic)).toBe(0.44);
    expect(Number(item.reorderLevel)).toBe(500);

    const history = await prisma.stockItemRate.findMany({ where: { stockItemId: item.id } });
    expect(history).toHaveLength(1);
    expect(Number(history[0].consumptionPerPic)).toBe(0.44);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_item_created", entityId: item.id },
    });
    expect(audit).not.toBeNull();
  });

  it("allows an empty rate (history stays empty)", async () => {
    await createItemAction(form({ ...base, consumptionPerPic: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?msg=created");
    const item = await onlyMinted();
    expect(item.consumptionPerPic).toBeNull();
    expect(await prisma.stockItemRate.count({ where: { stockItemId: item.id } })).toBe(0);
  });

  // The dialog only reveals the recipe select for kind = blend, so the empty
  // form arriving here is exactly "user picked blend and submitted nothing".
  it("rejects a blend item with no recipe with err=recipe", async () => {
    await createItemAction(form({ ...base, kind: "blend" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=recipe");
    expect(await mintedCount()).toBe(0);
  });

  it("creates a blend item once a recipe is chosen", async () => {
    const recipe = await prisma.recipe.create({
      data: {
        code: `${PREFIX}RCP`,
        nameBn: "রেসিপি",
        nameEn: "Act Recipe",
        outputStockItemId: FIX.itemId2,
      },
    });

    await createItemAction(form({ ...base, kind: "blend", recipeId: recipe.id })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/stock/items?msg=created");
    const item = await onlyMinted();
    expect(item.kind).toBe("blend");
    expect(item.recipeId).toBe(recipe.id);
  });
});

describe("updateItemAction", () => {
  it("rejects a missing id with err=code", async () => {
    await updateItemAction(form({ ...base, id: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=code");
  });

  it("updates the name and deactivates the item", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    const item = await onlyMinted();

    await updateItemAction(
      form({
        id: item.id,
        nameBn: "নাম বদল",
        nameEn: "Renamed",
        reorderLevel: "250",
        consumptionPerPic: "",
        isActive: "0",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=updated");
    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: item.id } });
    expect(after.nameEn).toBe("Renamed");
    expect(Number(after.reorderLevel)).toBe(250);
    expect(after.isActive).toBe(false);
  });

  it("appends a rate-history row when the rate changes", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    const item = await onlyMinted();

    await updateItemAction(
      form({
        id: item.id,
        nameBn: base.nameBn,
        nameEn: base.nameEn,
        consumptionPerPic: "০.৬",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=updated");
    const history = await prisma.stockItemRate.findMany({
      where: { stockItemId: item.id },
      orderBy: { effectiveFrom: "asc" },
    });
    expect(history.map((h) => Number(h.consumptionPerPic))).toEqual([0.44, 0.6]);
  });

  it("rejects a negative rate with err=rate", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    const item = await onlyMinted();

    await updateItemAction(
      form({ id: item.id, nameBn: base.nameBn, nameEn: base.nameEn, consumptionPerPic: "-2" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=rate");
    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: item.id } });
    expect(Number(after.consumptionPerPic)).toBe(0.44); // unchanged
  });

  it("rejects a blend update whose recipe was cleared with err=recipe", async () => {
    const recipe = await prisma.recipe.create({
      data: {
        code: `${PREFIX}RCP`,
        nameBn: "রেসিপি",
        nameEn: "Act Recipe",
        outputStockItemId: FIX.itemId2,
      },
    });
    await createItemAction(form({ ...base, kind: "blend", recipeId: recipe.id })).catch(
      () => undefined,
    );
    const item = await onlyMinted();

    // Empty select value: the dialog renders the field, so an empty string -
    // not an absent field - is what a cleared dropdown submits.
    await updateItemAction(
      form({ id: item.id, nameBn: base.nameBn, nameEn: base.nameEn, recipeId: "" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=recipe");
    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: item.id } });
    expect(after.recipeId).toBe(recipe.id); // unchanged
  });
});

describe("setItemStockAction", () => {
  // This action writes movements, and stock_movement is append-only: an item
  // with movements could never be torn down again, so the block runs against
  // the persistent fixture item and resets balances around itself.
  beforeEach(resetBalances);
  afterAll(resetBalances);

  /** The modal's form: one warehouseId/qty pair, plus escape hatches. */
  function stockForm(overrides: { qty?: string; noWarehouse?: boolean } = {}): FormData {
    const fd = form({
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: overrides.qty ?? "750",
    });
    if (overrides.noWarehouse) fd.delete("warehouseId");
    return fd;
  }

  async function balance(): Promise<number> {
    const row = await prisma.stockBalance.findUnique({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
    });
    return row ? Number(row.quantity) : Number.NaN;
  }

  const auditCount = () =>
    prisma.auditLog.count({ where: { action: "stock_levels_set", entityId: FIX.itemId } });

  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(setItemStockAction(stockForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without data.correct (admin-only correction)", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });
    actAs("no-such-user");

    await expect(setItemStockAction(stockForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });

    // Denied before any write: no movement, no balance change.
    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(before);
    expect(await balance()).toBe(0);
  });

  it("sets the balance, audits and redirects to msg=stock", async () => {
    const auditsBefore = await auditCount();

    await setItemStockAction(stockForm()).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=stock");
    expect(await balance()).toBe(750);
    expect(await auditCount()).toBe(auditsBefore + 1);
  });

  it("accepts a qty typed in BENGALI digits", async () => {
    await setItemStockAction(stockForm({ qty: "৭৫০" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=stock");
    expect(await balance()).toBe(750);
  });

  it("maps an empty qty to err=stockqty instead of ZEROING the warehouse", async () => {
    // parseNum("") is NaN, not 0 - a cleared input must never drain stock.
    await setItemStockAction(stockForm({ qty: "" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=stockqty");
    expect(await balance()).toBe(0);
  });

  it("maps a NEGATIVE qty to err=stockqty", async () => {
    await setItemStockAction(stockForm({ qty: "-5" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=stockqty");
    expect(await balance()).toBe(0);
  });

  it("maps a missing warehouse field to err=stockqty", async () => {
    await setItemStockAction(stockForm({ noWarehouse: true })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=stockqty");
    expect(await balance()).toBe(0);
  });
});
