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
 *
 * Since client request 2026-12-22 the create form carries no `code`: the
 * action mints the next free `RCP-###` and ignores anything posted. Rows this
 * suite creates are therefore found and torn down by the GENERATED prefix
 * (the action returns only a redirect).
 */

const MINTED = "RCP-"; // codes createRecipeAction generates

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  const recipes = await prisma.recipe.findMany({
    where: { code: { startsWith: MINTED } },
    select: { id: true },
  });
  const ids = recipes.map((r) => r.id);
  if (ids.length > 0) {
    await prisma.recipe.deleteMany({ where: { id: { in: ids } } }); // cascades RecipeItem
  }
});

/** The one recipe this suite has created (cleared before every test). */
const onlyMinted = () => prisma.recipe.findFirstOrThrow({ where: { code: { startsWith: MINTED } } });
const mintedCount = () => prisma.recipe.count({ where: { code: { startsWith: MINTED } } });

/**
 * A staff member with ONLY the agent_handler role - the profile that runs
 * batches. Fixed id so the row is reused across runs instead of piling up.
 */
async function seedHandler(): Promise<string> {
  const id = "svc-recipe-handler";
  await prisma.user.upsert({
    where: { id },
    update: { isActive: true, deletedAt: null },
    create: {
      id,
      email: "svc-recipe-handler@grameenbiri.local",
      name: "Svc Handler",
      passwordHash: "not-a-real-hash",
      locale: "en",
    },
  });
  const role = await prisma.role.findUniqueOrThrow({ where: { code: "agent_handler" } });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: id, roleId: role.id } },
    update: {},
    create: { userId: id, roleId: role.id },
  });
  return id;
}

function recipeForm(
  overrides: Record<string, string> = {},
  items: Array<{ id: string; ratio: string }> = [{ id: FIX.itemId, ratio: "100" }],
): FormData {
  const fd = form({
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
    expect(await mintedCount()).toBe(0);
  });

  it("rejects a missing field with err=item", async () => {
    await createRecipeAction(recipeForm({ nameEn: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?err=item");
  });

  it("rejects a ratio total other than 100 with err=ratio", async () => {
    await createRecipeAction(recipeForm({}, [{ id: FIX.itemId, ratio: "60" }])).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/stock/recipes?err=ratio");
  });

  it("mints an RCP-### code - the form cannot supply one", async () => {
    // Two creates in a row: each gets the next free handle, and a `code`
    // posted by a crafted request is ignored rather than honoured.
    await createRecipeAction(recipeForm()).catch(() => undefined);
    await createRecipeAction(recipeForm({ nameEn: "Act Recipe Two", code: "HIJACKED" })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/stock/recipes?msg=created");
    const rows = await prisma.recipe.findMany({
      where: { code: { startsWith: MINTED } },
      orderBy: { code: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^RCP-\d{3,}$/)]),
    );
    expect(new Set(rows.map((r) => r.code)).size).toBe(2);
    expect(rows.some((r) => r.code === "HIJACKED")).toBe(false);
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
    const recipe = await onlyMinted();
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

  it("refuses a user with neither code", async () => {
    actAs("no-such-user");
    await expect(
      setRecipeStatusAction(form({ id: "whatever", status: "active" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
  });

  it("archives and restores a recipe - the soft delete and its undo", async () => {
    await createRecipeAction(recipeForm()).catch(() => undefined);
    const recipe = await onlyMinted();

    await setRecipeStatusAction(form({ id: recipe.id, status: "archived" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?msg=status");
    expect(
      (await prisma.recipe.findFirstOrThrow({ where: { id: recipe.id } })).status,
    ).toBe("archived");

    await setRecipeStatusAction(form({ id: recipe.id, status: "active" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/recipes?msg=status");
    expect(
      (await prisma.recipe.findFirstOrThrow({ where: { id: recipe.id } })).status,
    ).toBe("active");
  });

  // A recipe needs no activation step (client call 2026-12-24): creation AND
  // status changes both sit behind recipe.manage, so a staff runner can do
  // neither - they simply mix with any non-archived recipe.
  it("refuses a staff handler both create and status change", async () => {
    await createRecipeAction(recipeForm()).catch(() => undefined); // admin mints it
    const recipe = await onlyMinted();
    const handlerId = await seedHandler();

    actAs(handlerId);
    await expect(
      createRecipeAction(recipeForm({ nameEn: "Handler Recipe" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
    await expect(
      setRecipeStatusAction(form({ id: recipe.id, status: "archived" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });

    // The row it refused to touch is exactly as the admin left it.
    expect(
      (await prisma.recipe.findFirstOrThrow({ where: { id: recipe.id } })).status,
    ).toBe("active");
  });
});
