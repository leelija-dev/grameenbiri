import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, UOM, resetBalances, seedFixtures } from "@test/service-fixtures";

import { createPurchaseAction, recordCorrectionAction, runMixAction } from "./actions";
import { createRecipe, setRecipeStatus } from "@/server/stock/recipes";

/**
 * Stock → Raw Material action tests (stock split 2026-12-17).
 *
 * Same contract as the old movements actions: success and failure show up
 * purely as `redirect()` targets, while the permission check and the
 * database write stay REAL. The Bengali-digit case is the P8 requirement -
 * "৭" must become 7, never NaN (NaN would reach MariaDB as NULL and 500).
 *
 * runMixAction (Blend tab) carries the runBatchAction cases that moved here
 * with run-batch from the Recipes menu (2026-12-18).
 */

const MIX_PREFIX = "SVC-RAW-MIX-";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  await prisma.purchaseReceipt.deleteMany({});
  // Recipes + batches created by the runMixAction tests (batches first:
  // nothing cascades them).
  const recipes = await prisma.recipe.findMany({
    where: { code: { startsWith: MIX_PREFIX } },
    select: { id: true },
  });
  const ids = recipes.map((r) => r.id);
  if (ids.length > 0) {
    const batches = await prisma.productionBatch.findMany({
      where: { recipeId: { in: ids } },
      select: { id: true },
    });
    const batchIds = batches.map((b) => b.id);
    if (batchIds.length > 0) {
      await prisma.productionBatchItem.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.productionBatch.deleteMany({ where: { id: { in: batchIds } } });
    }
    await prisma.recipe.deleteMany({ where: { id: { in: ids } } });
  }
});

/** A correction form with Bengali qty by default. */
function correctionForm(overrides: Record<string, string> = {}, qty = "৭"): FormData {
  const fd = form({
    kind: "opening",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    occurredAt: "2026-12-01",
    note: "",
    ...overrides,
  });
  fd.append("uom", UOM.gram);
  fd.append("qty", qty);
  return fd;
}

async function setBalance(qty: number): Promise<void> {
  await prisma.stockBalance.update({
    where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
    data: { quantity: qty },
  });
}

async function balance(itemId: string = FIX.itemId): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

describe("recordCorrectionAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(recordCorrectionAction(correctionForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without stock.write", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });
    actAs("no-such-user");
    await expect(recordCorrectionAction(correctionForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(before);
  });

  it("accepts a qty typed in BENGALI digits", async () => {
    await recordCorrectionAction(correctionForm({}, "৭")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&msg=created");
    expect(await balance()).toBe(7);
  });

  it("accepts grouped Bengali digits", async () => {
    await recordCorrectionAction(correctionForm({}, "১,২৩৪")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&msg=created");
    expect(await balance()).toBe(1234);
  });

  it("maps an oversell to err=insufficient and changes nothing", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });
    await setBalance(100);
    // mix_out is an OUTFLOW - an opening would simply add stock and never fail.
    await recordCorrectionAction(correctionForm({ kind: "mix_out" }, "৫০০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&err=insufficient");
    expect(await balance()).toBe(100);
    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(before);
  });

  it("REFUSES a kind this menu does not own (purchase, to_agent, biri_received)", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });

    for (const kind of ["purchase", "to_agent", "biri_received", "from_packaging", "teleport"]) {
      await recordCorrectionAction(correctionForm({ kind })).catch(() => undefined);
      expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&err=bad_kind");
    }

    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(before);
    expect(await balance()).toBe(0);
  });

  it("maps missing required fields to err=empty", async () => {
    await recordCorrectionAction(correctionForm({ stockItemId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&err=empty");
  });

  it("maps an unparseable qty to err=bad_qty rather than a 500", async () => {
    await setBalance(100);
    await recordCorrectionAction(correctionForm({}, "not-a-number")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&err=bad_qty");
    expect(await balance()).toBe(100);
  });

  it("maps an unknown warehouse to err=inactive", async () => {
    await recordCorrectionAction(correctionForm({ warehouseId: "ghost" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/raw?tab=adjustment&err=inactive");
  });
});

describe("createPurchaseAction", () => {
  function purchaseForm(overrides: Record<string, string> = {}): FormData {
    const fd = form({
      supplier: "Sundar Traders",
      receiptDate: "2026-12-02",
      totalAmount: "১৫০০",
      note: "",
      line_count: "1",
      line_item_0: FIX.itemId,
      line_wh_0: FIX.warehouseId,
      line_uom_0: UOM.gram,
      line_qty_0: "৭০",
      ...overrides,
    });
    return fd;
  }

  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createPurchaseAction(purchaseForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without stock.purchase", async () => {
    actAs("no-such-user"); // no roles -> no permissions
    await expect(createPurchaseAction(purchaseForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });

  it("stores the receipt, posts the line and parses BENGALI digits", async () => {
    await createPurchaseAction(purchaseForm()).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&msg=purchased");
    const rows = await prisma.purchaseReceipt.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].supplier).toBe("Sundar Traders");
    expect(Number(rows[0].totalAmount)).toBe(1500);

    const lines = await prisma.stockMovement.findMany({
      where: { refType: "purchase_receipt", refId: rows[0].id },
    });
    expect(lines).toHaveLength(1);
    expect(Number(lines[0].quantity)).toBe(70);
    expect(await balance()).toBe(70);
  });

  it("posts one movement per row", async () => {
    const fd = purchaseForm({
      line_count: "2",
      line_item_1: FIX.itemId2,
      line_wh_1: FIX.warehouseId,
      line_uom_1: UOM.gram,
      line_qty_1: "30",
    });
    await createPurchaseAction(fd).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&msg=purchased");
    const rows = await prisma.purchaseReceipt.findMany();
    const lines = await prisma.stockMovement.findMany({
      where: { refType: "purchase_receipt", refId: rows[0].id },
    });
    expect(lines).toHaveLength(2);
  });

  it("maps a bad date to err=date and writes nothing", async () => {
    await createPurchaseAction(purchaseForm({ receiptDate: "nonsense" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&err=date");
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });

  it("maps an empty receipt to err=empty", async () => {
    await createPurchaseAction(purchaseForm({ line_count: "0" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&err=empty");
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });

  it("maps an unparseable qty to err=bad_qty", async () => {
    await createPurchaseAction(purchaseForm({ line_qty_0: "abc" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&err=bad_qty");
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });

  it("rejects a non-image upload with err=image", async () => {
    const fd = purchaseForm();
    fd.set("image", new File([new Uint8Array([0x7f, 0x45, 0x4c, 0x46])], "evil.sh", {
      type: "application/x-sh",
    }));
    await createPurchaseAction(fd).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&err=image");
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });

  it("stores an allow-listed image and serves it back", async () => {
    const fd = purchaseForm();
    fd.set("image", new File([new Uint8Array([137, 80, 78, 71])], "bill.png", { type: "image/png" }));
    await createPurchaseAction(fd).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=purchase&msg=purchased");
    const row = await prisma.purchaseReceipt.findFirstOrThrow({});
    expect(row.imageMime).toBe("image/png");
    expect(row.imageBytes).not.toBeNull();
    expect(new Uint8Array(row.imageBytes!)).toEqual(new Uint8Array([137, 80, 78, 71]));
  });
});

describe("runMixAction", () => {
  async function activeRecipe(code: string): Promise<string> {
    const recipe = await createRecipe({
      code,
      nameBn: "রেসিপি",
      nameEn: "Mix Recipe",
      outputStockItemId: FIX.itemId2,
      items: [{ stockItemId: FIX.itemId, ratio: 100 }],
      actorId: FIX.userId,
    });
    await setRecipeStatus(recipe.id, "active", FIX.userId);
    return recipe.id;
  }

  const mixForm = (recipeId: string, qty: string, loss = "0") =>
    form({ recipeId, warehouseId: FIX.warehouseId, outputQty: qty, lossQty: loss, note: "" });

  it("refuses a user without production.batch_write", async () => {
    const recipeId = await activeRecipe(`${MIX_PREFIX}1`);
    actAs("no-such-user");
    await expect(runMixAction(mixForm(recipeId, "100"))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
  });

  it("rejects a missing recipe with err=item", async () => {
    await runMixAction(mixForm("", "100")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/raw?tab=blend&err=item");
  });

  it("rejects an ARCHIVED recipe with err=not_active", async () => {
    const recipe = await createRecipe({
      code: `${MIX_PREFIX}2`,
      nameBn: "রেসিপি",
      nameEn: "Draft",
      outputStockItemId: FIX.itemId2,
      items: [{ stockItemId: FIX.itemId, ratio: 100 }],
      actorId: FIX.userId,
    });

    // Archived = the soft delete; only that state refuses a batch. A draft
    // row runs fine - "active unless archived" (client call 2026-12-24).
    await setRecipeStatus(recipe.id, "archived", FIX.userId);

    await runMixAction(mixForm(recipe.id, "100")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/raw?tab=blend&err=not_active");
  });

  it("maps a short stock to err=insufficient and moves nothing", async () => {
    const recipeId = await activeRecipe(`${MIX_PREFIX}3`);
    await setBalance(10);

    await runMixAction(mixForm(recipeId, "800", "200")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=blend&err=insufficient");
    expect(await balance()).toBe(10);
    expect(await prisma.productionBatch.count({ where: { recipeId } })).toBe(0);
  });

  it("runs a batch, parsing a BENGALI output qty", async () => {
    const recipeId = await activeRecipe(`${MIX_PREFIX}4`);
    await setBalance(1000);

    await runMixAction(mixForm(recipeId, "৮০০", "২০০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/raw?tab=blend&msg=mixed");
    expect(await balance()).toBe(0); // 1000 consumed (800 + 200)
    expect(await balance(FIX.itemId2)).toBe(800); // blend credited

    const batch = await prisma.productionBatch.findFirstOrThrow({
      where: { recipeId },
      orderBy: { producedAt: "desc" },
    });
    expect(Number(batch.inputQty)).toBe(1000);
    expect(Number(batch.outputQty)).toBe(800);

    // The batch posts its own ledger rows, stamped with the batch id.
    const moves = await prisma.stockMovement.findMany({
      where: { refType: "batch", refId: batch.id },
    });
    expect(moves).toHaveLength(2);
  });

  it("maps a zero output to err=output", async () => {
    const recipeId = await activeRecipe(`${MIX_PREFIX}5`);
    await setBalance(100);
    await runMixAction(mixForm(recipeId, "0")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/raw?tab=blend&err=output");
  });
});
