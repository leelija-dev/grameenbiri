import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, seedFixtures } from "@test/service-fixtures";

import { createRecipeAction, runBatchAction, setRecipeStatusAction } from "./actions";

/**
 * Recipe & batch action tests (PLAN §5.5 / M3).
 *
 * runBatch is the action that moves real stock: it must consume the raws and
 * credit the blend in one transaction, or report why it could not.
 */

const PREFIX = "SVC-ACT-RCP-";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  const recipes = await prisma.recipe.findMany({
    where: { code: { startsWith: PREFIX } },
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

function recipeForm(
  overrides: Record<string, string> = {},
  items: Array<{ id: string; ratio: string }> = [{ id: FIX.itemId, ratio: "100" }],
): FormData {
  const fd = form({
    code: `${PREFIX}1`,
    nameBn: "রেসিপি",
    nameEn: "Act Recipe",
    outputStockItemId: FIX.itemId2,
    expectedYieldPct: "",
    ...overrides,
  });
  for (const item of items) {
    fd.append("rawItem", item.id);
    fd.append("ratio", item.ratio);
  }
  return fd;
}

async function setBalance(qty: number): Promise<void> {
  await prisma.stockBalance.update({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
    data: { quantity: qty },
  });
}

async function balance(itemId: string = FIX.itemId): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : 0;
}

describe("createRecipeAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createRecipeAction(recipeForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without recipe.manage", async () => {
    actAs("no-such-user");
    await expect(createRecipeAction(recipeForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.recipe.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a missing field with err=item", async () => {
    await createRecipeAction(recipeForm({ code: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=item");
  });

  it("rejects a ratio total other than 100 with err=ratio", async () => {
    await createRecipeAction(recipeForm({}, [{ id: FIX.itemId, ratio: "60" }])).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/stock/recipes?err=ratio");
  });

  it("rejects a duplicate code with err=dup", async () => {
    await createRecipeAction(recipeForm()).catch(() => undefined);
    await createRecipeAction(recipeForm()).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=dup");
  });

  it("creates a recipe with both raws and audits it", async () => {
    await createRecipeAction(
      recipeForm(
        { expectedYieldPct: "৯২" },
        [
          { id: FIX.itemId, ratio: "70" },
          { id: FIX.itemId2, ratio: "30" },
        ],
      ),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/recipes?msg=created");
    const recipe = await prisma.recipe.findFirstOrThrow({ where: { code: `${PREFIX}1` } });
    expect(Number(recipe.expectedYieldPct)).toBe(92);
    expect(await prisma.recipeItem.count({ where: { recipeId: recipe.id } })).toBe(2);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "recipe_created", entityId: recipe.id },
    });
    expect(audit).not.toBeNull();
  });
});

describe("setRecipeStatusAction", () => {
  it("rejects an invalid status with err=item", async () => {
    await setRecipeStatusAction(form({ id: "anything", status: "banana" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=item");
  });

  it("rejects an unknown recipe with err=item", async () => {
    await setRecipeStatusAction(form({ id: "ghost", status: "active" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=item");
  });

  it("activates a recipe", async () => {
    await createRecipeAction(recipeForm()).catch(() => undefined);
    const recipe = await prisma.recipe.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await setRecipeStatusAction(form({ id: recipe.id, status: "active" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/recipes?msg=status");
    const after = await prisma.recipe.findFirstOrThrow({ where: { id: recipe.id } });
    expect(after.status).toBe("active");
  });
});

describe("runBatchAction", () => {
  async function activeRecipe(code = `${PREFIX}B1`): Promise<string> {
    await createRecipeAction(recipeForm({ code })).catch(() => undefined);
    const recipe = await prisma.recipe.findFirstOrThrow({ where: { code } });
    await setRecipeStatusAction(form({ id: recipe.id, status: "active" })).catch(() => undefined);
    return recipe.id;
  }

  const batchForm = (recipeId: string, qty: string, loss = "0") =>
    form({ recipeId, warehouseId: FIX.warehouseId, outputQty: qty, lossQty: loss, note: "act" });

  it("refuses a user without production.batch_write", async () => {
    const recipeId = await activeRecipe();
    actAs("no-such-user");
    await expect(runBatchAction(batchForm(recipeId, "100"))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
  });

  it("rejects a missing recipe with err=item", async () => {
    await runBatchAction(batchForm("", "100")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=item");
  });

  it("rejects an inactive recipe with err=not_active", async () => {
    await createRecipeAction(recipeForm({ code: `${PREFIX}B2` })).catch(() => undefined);
    const recipe = await prisma.recipe.findFirstOrThrow({ where: { code: `${PREFIX}B2` } });

    await runBatchAction(batchForm(recipe.id, "100")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=not_active");
  });

  it("maps a short stock to err=insufficient and moves nothing", async () => {
    const recipeId = await activeRecipe(`${PREFIX}B3`);
    await setBalance(10);

    await runBatchAction(batchForm(recipeId, "800", "200")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/recipes?err=insufficient");
    expect(await balance()).toBe(10);
    expect(await prisma.productionBatch.count({ where: { recipeId } })).toBe(0);
  });

  it("runs a batch, parsing a BENGALI output qty", async () => {
    const recipeId = await activeRecipe(`${PREFIX}B4`);
    await setBalance(1000);

    await runBatchAction(batchForm(recipeId, "৮০০", "২০০")).catch(() => undefined);

    // URLSearchParams percent-encodes the colon in `batch:B-...`.
    expect(decodeURIComponent(lastRedirect() ?? "")).toMatch(
      /^\/stock\/recipes\?msg=batch:B-/,
    );
    expect(await balance()).toBe(0); // 1000 consumed (800 + 200)
    expect(await balance(FIX.itemId2)).toBe(800); // blend credited

    const batch = await prisma.productionBatch.findFirstOrThrow({
      where: { recipeId },
      orderBy: { producedAt: "desc" },
    });
    expect(Number(batch.inputQty)).toBe(1000);
    expect(Number(batch.outputQty)).toBe(800);
  });

  it("maps a zero output to err=output", async () => {
    const recipeId = await activeRecipe(`${PREFIX}B5`);
    await setBalance(100);
    await runBatchAction(batchForm(recipeId, "0")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=output");
  });
});
