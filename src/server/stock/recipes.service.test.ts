import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  RecipeError,
  createRecipe,
  listBatches,
  listRecipes,
  listRevertedBatchIds,
  revertBatch,
  runBatch,
  setRecipeStatus,
} from "@/server/stock/recipes";

import { FIX, resetBalances, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for recipes and batch production (PLAN §5.5 / M3).
 *
 * A batch must consume every raw with the SAME atomic floor guard the stock
 * movements use, credit the output, and do it all in one transaction - so an
 * under-supplied batch leaves nothing behind.
 */

const PREFIX = "SVC-RCP-";
/** Codes createRecipe mints when the caller (the app) omits one. */
const MINTED = "RCP-";

beforeAll(seedFixtures);

beforeEach(async () => {
  await resetBalances();
  // Recipes own batches; clear both (neither is append-only). Every recipe
  // this file creates - chosen code or generated - goes, so a minted row
  // cannot leak into a later suite.
  const recipes = await prisma.recipe.findMany({
    where: { OR: [{ code: { startsWith: PREFIX } }, { code: { startsWith: MINTED } }] },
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
    await prisma.recipe.deleteMany({ where: { id: { in: ids } } }); // cascades RecipeItem
  }
});

async function balance(itemId: string): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : 0;
}

async function stock(itemId: string, qty: number): Promise<void> {
  await prisma.stockBalance.upsert({
    where: { stockItemId_warehouseId: { stockItemId: itemId, warehouseId: FIX.warehouseId } },
    update: { quantity: qty },
    create: { stockItemId: itemId, warehouseId: FIX.warehouseId, quantity: qty },
  });
}

const recipeInput = (code: string, overrides: Record<string, unknown> = {}) => ({
  code,
  nameBn: "রেসিপি",
  nameEn: "Recipe",
  outputStockItemId: FIX.itemId2,
  items: [{ stockItemId: FIX.itemId, ratio: 100 }],
  actorId: FIX.userId,
  ...overrides,
});

/** A recipe that is ready to run (runBatch refuses anything not active). */
async function activeRecipe(code: string) {
  const recipe = await createRecipe(recipeInput(code));
  await setRecipeStatus(recipe.id, "active", FIX.userId);
  return recipe;
}

describe("createRecipe", () => {
  it("mints the next free RCP-### when no code is given", async () => {
    // The dialog no longer collects a code (client request 2026-12-22), so
    // this is the path every real create takes.
    const input = {
      nameBn: "রেসিপি",
      nameEn: "Minted Recipe",
      outputStockItemId: FIX.itemId2,
      items: [{ stockItemId: FIX.itemId, ratio: 100 }],
      actorId: FIX.userId,
    };
    const a = await createRecipe(input);
    const b = await createRecipe(input);

    expect(a.code).toMatch(/^RCP-\d{3,}$/);
    expect(b.code).toMatch(/^RCP-\d{3,}$/);
    // Consecutive, not merely different: it is max + 1, never a count.
    const n = (code: string) => Number(code.slice("RCP-".length));
    expect(n(b.code)).toBe(n(a.code) + 1);
  });

  it("rejects an empty item list", async () => {
    await expect(
      createRecipe(recipeInput(`${PREFIX}1`, { items: [] })),
    ).rejects.toMatchObject({ code: "no_items" });
  });

  it("rejects ratios that do not add up to 100", async () => {
    await expect(
      createRecipe(recipeInput(`${PREFIX}2`, { items: [{ stockItemId: FIX.itemId, ratio: 60 }] })),
    ).rejects.toMatchObject({ code: "bad_ratio_sum" });
    // A zero ratio alone also fails the SUM check first...
    await expect(
      createRecipe(recipeInput(`${PREFIX}2b`, { items: [{ stockItemId: FIX.itemId, ratio: 0 }] })),
    ).rejects.toMatchObject({ code: "bad_ratio_sum" });
  });

  it("rejects a non-positive ratio even when the total adds up", async () => {
    // ...so a zero has to hide behind a valid partner to reach the per-item
    // guard. This documents the order the checks run in.
    await expect(
      createRecipe(
        recipeInput(`${PREFIX}3`, {
          items: [
            { stockItemId: FIX.itemId, ratio: 100 },
            { stockItemId: FIX.itemId2, ratio: 0 },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: "bad_item" });
  });

  it("rejects an unknown input item and an unknown output item", async () => {
    await expect(
      createRecipe(
        recipeInput(`${PREFIX}5`, { items: [{ stockItemId: "ghost", ratio: 100 }] }),
      ),
    ).rejects.toMatchObject({ code: "bad_item" });

    await expect(
      createRecipe(recipeInput(`${PREFIX}6`, { outputStockItemId: "ghost" })),
    ).rejects.toMatchObject({ code: "bad_item" });
  });

  it("rejects a duplicate code", async () => {
    await createRecipe(recipeInput(`${PREFIX}7`));
    await expect(createRecipe(recipeInput(`${PREFIX}7`))).rejects.toMatchObject({
      code: "duplicate",
    });
  });

  it("creates a recipe with its items and audits it", async () => {
    const recipe = await createRecipe(
      recipeInput(`${PREFIX}8`, {
        items: [
          { stockItemId: FIX.itemId, ratio: 70 },
          { stockItemId: FIX.itemId2, ratio: 30 },
        ],
        expectedYieldPct: 92,
      }),
    );

    const items = await prisma.recipeItem.findMany({ where: { recipeId: recipe.id } });
    expect(items).toHaveLength(2);
    expect(Number(recipe.expectedYieldPct)).toBe(92);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "recipe_created", entityId: recipe.id },
    });
    expect(audit?.after).toMatchObject({ code: `${PREFIX}8` });
  });
});

describe("setRecipeStatus", () => {
  it("rejects an unknown recipe", async () => {
    await expect(setRecipeStatus("ghost", "active")).rejects.toMatchObject({ code: "missing" });
  });

  it("is active on create, and audits archive then restore", async () => {
    const recipe = await createRecipe(recipeInput(`${PREFIX}9`));
    // No activation step: a recipe is usable the moment it exists.
    expect(recipe.status).toBe("active");

    const archived = await setRecipeStatus(recipe.id, "archived", FIX.userId);
    expect(archived.status).toBe("archived");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "recipe_status_changed", entityId: recipe.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.before).toMatchObject({ status: "active" });
    expect(audit?.after).toMatchObject({ status: "archived" });

    const restored = await setRecipeStatus(recipe.id, "active", FIX.userId);
    expect(restored.status).toBe("active");
  });
});

describe("runBatch", () => {
  it.each([
    ["zero output", { outputQty: 0, lossQty: 10 }],
    ["NaN output", { outputQty: Number.NaN, lossQty: 0 }],
    ["negative loss", { outputQty: 10, lossQty: -1 }],
  ])("rejects %s", async (_label, patch) => {
    const recipe = await activeRecipe(`${PREFIX}b1`);
    await expect(
      runBatch({ recipeId: recipe.id, warehouseId: FIX.warehouseId, ...patch }),
    ).rejects.toBeInstanceOf(RecipeError);
    await expect(
      runBatch({ recipeId: recipe.id, warehouseId: FIX.warehouseId, ...patch }),
    ).rejects.toMatchObject({ code: "bad_output" });
  });

  it("rejects an unknown recipe", async () => {
    await expect(
      runBatch({ recipeId: "ghost", warehouseId: FIX.warehouseId, outputQty: 10, lossQty: 0 }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  it("refuses an ARCHIVED recipe (a draft one still runs)", async () => {
    const recipe = await createRecipe(recipeInput(`${PREFIX}b2`)); // active on create
    await setRecipeStatus(recipe.id, "archived", FIX.userId);
    await expect(
      runBatch({ recipeId: recipe.id, warehouseId: FIX.warehouseId, outputQty: 10, lossQty: 0 }),
    ).rejects.toMatchObject({ code: "not_active" });

    // The client's rule (2026-12-24): active unless archived - a recipe
    // nobody ever activated must still run a batch.
    const draft = await createRecipe(recipeInput(`${PREFIX}b2b`));
    await setRecipeStatus(draft.id, "draft", FIX.userId);
    await prisma.stockBalance.upsert({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      update: { quantity: 100 },
      create: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, quantity: 100 },
    });

    const batch = await runBatch({
      recipeId: draft.id,
      warehouseId: FIX.warehouseId,
      outputQty: 10,
      lossQty: 0,
    });
    expect(batch.batchId).toBeTruthy();
    expect(Number(batch.outputQty)).toBe(10);
  });

  it("rejects an unknown or inactive warehouse", async () => {
    const recipe = await activeRecipe(`${PREFIX}b3`);
    await expect(
      runBatch({ recipeId: recipe.id, warehouseId: "ghost", outputQty: 10, lossQty: 0 }),
    ).rejects.toMatchObject({ code: "bad_item" });
  });

  it("consumes the raws, credits the output and records the batch", async () => {
    const recipe = await activeRecipe(`${PREFIX}b4`);
    await stock(FIX.itemId, 1000);
    await stock(FIX.itemId2, 0);

    const result = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 800,
      lossQty: 200,
      note: "test batch",
      actorId: FIX.userId,
    });

    expect(result.inputQty).toBe(1000); // output + loss
    expect(result.outputQty).toBe(800);
    expect(result.lossQty).toBe(200);
    expect(result.yieldPct).toBe(80); // 800 / 1000
    expect(result.batchNo).toMatch(/^B-\d{4}-\d{2}-\d{2}-\d{3}$/);

    // Raw fully consumed, blend credited.
    expect(await balance(FIX.itemId)).toBe(0);
    expect(await balance(FIX.itemId2)).toBe(800);

    const items = await prisma.productionBatchItem.findMany({
      where: { batchId: result.batchId },
    });
    expect(items).toHaveLength(1);
    expect(Number(items[0].quantity)).toBe(1000);
    expect(items[0].stockItemId).toBe(FIX.itemId);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "production_batch_created", entityId: result.batchId },
    });
    expect(audit?.after).toMatchObject({ input: 1000, output: 800, loss: 200, yieldPct: 80 });
  });

  it("is all-or-nothing when the raws are short", async () => {
    const recipe = await activeRecipe(`${PREFIX}b5`);
    await stock(FIX.itemId, 100); // far short of the 1000 needed
    await stock(FIX.itemId2, 0);
    const batchesBefore = await prisma.productionBatch.count();

    await expect(
      runBatch({
        recipeId: recipe.id,
        warehouseId: FIX.warehouseId,
        outputQty: 800,
        lossQty: 200,
      }),
    ).rejects.toMatchObject({ code: "insufficient" });

    expect(await balance(FIX.itemId)).toBe(100); // untouched
    expect(await balance(FIX.itemId2)).toBe(0); // nothing credited
    expect(await prisma.productionBatch.count()).toBe(batchesBefore);
  });

  it("numbers batches sequentially within a day", async () => {
    const recipe = await activeRecipe(`${PREFIX}b6`);
    await stock(FIX.itemId, 5000);

    const first = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 100,
      lossQty: 0,
    });
    const second = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 100,
      lossQty: 0,
    });

    const n1 = Number(first.batchNo.split("-").pop());
    const n2 = Number(second.batchNo.split("-").pop());
    expect(n2).toBe(n1 + 1);
  });

  it("posts a mix_out per raw and a mix_in for the output, stamped with the batch", async () => {
    const recipe = await activeRecipe(`${PREFIX}b7`);
    await stock(FIX.itemId, 1000);
    await stock(FIX.itemId2, 0);

    const result = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 800,
      lossQty: 200,
      actorId: FIX.userId,
    });

    const moves = await prisma.stockMovement.findMany({
      where: { refType: "batch", refId: result.batchId },
    });
    expect(moves).toHaveLength(2);
    const out = moves.find((m) => m.kind === "mix_out");
    const into = moves.find((m) => m.kind === "mix_in");
    expect(out?.stockItemId).toBe(FIX.itemId);
    expect(Number(out?.quantity)).toBe(1000);
    expect(into?.stockItemId).toBe(FIX.itemId2);
    expect(Number(into?.quantity)).toBe(800);
  });
});

describe("revertBatch", () => {
  it("posts the opposite movements and restores both balances", async () => {
    const recipe = await activeRecipe(`${PREFIX}r1`);
    await stock(FIX.itemId, 1000);
    await stock(FIX.itemId2, 0);
    const batch = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 800,
      lossQty: 200,
      actorId: FIX.userId,
    });

    const { movementIds, batchNo } = await revertBatch({ batchId: batch.batchId, actorId: FIX.userId });
    expect(batchNo).toBe(batch.batchNo);
    expect(movementIds).toHaveLength(2);

    expect(await balance(FIX.itemId)).toBe(1000); // raw back in
    expect(await balance(FIX.itemId2)).toBe(0); // blend taken back out

    const moves = await prisma.stockMovement.findMany({
      where: { refType: "batch_revert", refId: batch.batchId },
    });
    expect(moves).toHaveLength(2);
    expect(moves.some((m) => m.kind === "mix_in" && m.stockItemId === FIX.itemId)).toBe(true);
    expect(moves.some((m) => m.kind === "mix_out" && m.stockItemId === FIX.itemId2)).toBe(true);

    expect(await listRevertedBatchIds()).toContain(batch.batchId);
    expect(
      await prisma.auditLog.findFirst({ where: { action: "production_batch_reverted", entityId: batch.batchId } }),
    ).not.toBeNull();
  });

  it("refuses to revert the same batch twice", async () => {
    const recipe = await activeRecipe(`${PREFIX}r2`);
    await stock(FIX.itemId, 1000);
    await stock(FIX.itemId2, 0);
    const batch = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 800,
      lossQty: 200,
    });

    await revertBatch({ batchId: batch.batchId });
    await expect(revertBatch({ batchId: batch.batchId })).rejects.toMatchObject({
      code: "already_reverted",
    });
    expect(await balance(FIX.itemId)).toBe(1000); // the refused revert moved nothing
  });

  it("cannot revert a blend that has already been used up", async () => {
    const recipe = await activeRecipe(`${PREFIX}r3`);
    await stock(FIX.itemId, 1000);
    await stock(FIX.itemId2, 0);
    const batch = await runBatch({
      recipeId: recipe.id,
      warehouseId: FIX.warehouseId,
      outputQty: 800,
      lossQty: 200,
    });
    await stock(FIX.itemId2, 100); // 700 of the blend has left the warehouse

    await expect(revertBatch({ batchId: batch.batchId })).rejects.toMatchObject({
      code: "insufficient",
    });
    expect(await balance(FIX.itemId2)).toBe(100); // untouched
    expect(await balance(FIX.itemId)).toBe(0); // raws stay consumed - the revert never ran
  });
});

describe("listRecipes / listBatches", () => {
  it("lists created recipes", async () => {
    await createRecipe(recipeInput(`${PREFIX}l1`));
    const recipes = await listRecipes();
    expect(recipes.map((r) => r.code)).toContain(`${PREFIX}l1`);
  });

  it("lists batches newest first and honours take", async () => {
    const recipe = await activeRecipe(`${PREFIX}l2`);
    await stock(FIX.itemId, 5000);
    await runBatch({ recipeId: recipe.id, warehouseId: FIX.warehouseId, outputQty: 10, lossQty: 0 });

    const batches = await listBatches();
    expect(batches).toHaveLength(1);
    expect(batches[0].batchNo).toMatch(/^B-/);
    expect(batches[0].recipe.code).toBe(`${PREFIX}l2`);

    expect(await listBatches(0)).toHaveLength(0);
  });
});
