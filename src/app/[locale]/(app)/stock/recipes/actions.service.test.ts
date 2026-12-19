import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, seedFixtures } from "@test/service-fixtures";

import { createRecipeAction, setRecipeStatusAction } from "./actions";

/**
 * Recipe action tests (PLAN §5.5 / M3).
 *
 * run-batch moved to Stock → Raw Material → Blend (2026-12-18); its action
 * tests live with runMixAction in stock/raw/actions.service.test.ts.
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
    await prisma.recipe.deleteMany({ where: { id: { in: ids } } }); // cascades RecipeItem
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
