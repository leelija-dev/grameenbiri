import type { RecipeStatus } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { roundQty } from "./uom";

/**
 * Recipe & batch production service (PLAN §5.2 / M4).
 *
 * Batch math: ratios describe the INPUT composition and must sum to 100.
 *   input   = output + loss
 *   raw_i   = input × ratio_i / 100   (rounding remainder assigned to the
 *             largest-ratio item so sum(raw) === input exactly)
 *
 * runBatch executes in ONE transaction: conditional atomic UPDATEs consume
 * every raw (oversell → rollback), the blend output is credited, and the
 * batch + items are recorded. Loss is derived, never trusted.
 */

export class RecipeError extends Error {
  constructor(
    public code:
      | "bad_ratio_sum"
      | "no_items"
      | "missing"
      | "not_active"
      | "bad_output"
      | "insufficient"
      | "bad_item"
      | "duplicate",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RecipeError";
  }
}

export type RecipeItemInput = { stockItemId: string; ratio: number };

/**
 * Per-raw requirements for a batch. Pure - unit tested.
 * Returns qty per stockItemId; sums exactly to inputQty.
 */
export function computeBatchRequirements(
  items: RecipeItemInput[],
  inputQty: number,
): Map<string, number> {
  const result = new Map<string, number>();
  if (items.length === 0) return result;
  // Proportional shares are rounded per item; the LAST (smallest ratio)
  // absorbs the rounding remainder so sum(raw) === inputQty exactly.
  const sorted = [...items].sort((a, b) => b.ratio - a.ratio);
  let assigned = 0;
  for (const [i, item] of sorted.entries()) {
    const qty =
      i === sorted.length - 1
        ? roundQty(inputQty - assigned)
        : roundQty((inputQty * item.ratio) / 100);
    result.set(item.stockItemId, qty);
    assigned = roundQty(assigned + qty);
  }
  return result;
}

export async function listRecipes(take?: number, skip = 0) {
  return prisma.recipe.findMany({
    where: { deletedAt: null },
    orderBy: [{ code: "asc" }, { version: "desc" }],
    // Unbounded by default: the unit test (and anything that wants the whole
    // catalog) calls listRecipes() with no args. The recipes PAGE passes a
    // take, which is the only caller that needs it.
    skip,
    ...(take === undefined ? {} : { take }),
    include: {
      items: { include: { stockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } } } },
      outputStockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } },
    },
  });
}

export type CreateRecipeInput = {
  code: string;
  nameBn: string;
  nameEn: string;
  outputStockItemId: string;
  expectedYieldPct?: number | null;
  items: RecipeItemInput[];
  actorId?: string | null;
};

export async function createRecipe(input: CreateRecipeInput) {
  if (input.items.length === 0) throw new RecipeError("no_items");
  const sum = input.items.reduce((acc, i) => acc + i.ratio, 0);
  if (Math.abs(sum - 100) > 0.0001) throw new RecipeError("bad_ratio_sum", `sum=${sum}`);
  for (const i of input.items) {
    if (!Number.isFinite(i.ratio) || i.ratio <= 0) throw new RecipeError("bad_item");
    const item = await prisma.stockItem.findFirst({
      where: { id: i.stockItemId, deletedAt: null },
      select: { id: true },
    });
    if (!item) throw new RecipeError("bad_item");
  }
  const output = await prisma.stockItem.findFirst({
    where: { id: input.outputStockItemId, deletedAt: null },
    select: { id: true },
  });
  if (!output) throw new RecipeError("bad_item");

  const existing = await prisma.recipe.findFirst({ where: { code: input.code, deletedAt: null } });
  if (existing) throw new RecipeError("duplicate");

  const recipe = await prisma.recipe.create({
    data: {
      code: input.code,
      nameBn: input.nameBn,
      nameEn: input.nameEn,
      outputStockItemId: input.outputStockItemId,
      expectedYieldPct: input.expectedYieldPct ?? null,
      items: { create: input.items.map((i) => ({ stockItemId: i.stockItemId, ratio: i.ratio })) },
    },
  });

  await recordAudit({
    accountId: input.actorId ?? null,
    action: "recipe_created",
    entity: "recipe",
    entityId: recipe.id,
    after: { code: input.code, items: input.items, output: input.outputStockItemId },
  });
  return recipe;
}

export async function setRecipeStatus(id: string, status: RecipeStatus, actorId?: string | null) {
  const recipe = await prisma.recipe.findFirst({ where: { id, deletedAt: null } });
  if (!recipe) throw new RecipeError("missing");
  const updated = await prisma.recipe.update({ where: { id }, data: { status } });
  await recordAudit({
    accountId: actorId ?? null,
    action: "recipe_status_changed",
    entity: "recipe",
    entityId: id,
    before: { status: recipe.status },
    after: { status },
  });
  return updated;
}

export type RunBatchInput = {
  recipeId: string;
  warehouseId: string;
  outputQty: number;
  lossQty: number;
  note?: string | null;
  actorId?: string | null;
};

export async function runBatch(input: RunBatchInput): Promise<{
  batchId: string;
  batchNo: string;
  inputQty: number;
  outputQty: number;
  lossQty: number;
  yieldPct: number;
}> {
  if (!Number.isFinite(input.outputQty) || input.outputQty <= 0 || !Number.isFinite(input.lossQty) || input.lossQty < 0) throw new RecipeError("bad_output");

  const recipe = await prisma.recipe.findFirst({
    where: { id: input.recipeId, deletedAt: null },
    include: { items: true, outputStockItem: { select: { id: true, code: true } } },
  });
  if (!recipe) throw new RecipeError("missing");
  if (recipe.status !== "active") throw new RecipeError("not_active");

  const warehouse = await prisma.warehouse.findFirst({
    where: { id: input.warehouseId, isActive: true },
    select: { id: true },
  });
  if (!warehouse) throw new RecipeError("bad_item");

  const inputQty = roundQty(input.outputQty + input.lossQty);
  const required = computeBatchRequirements(
    recipe.items.map((i) => ({ stockItemId: i.stockItemId, ratio: Number(i.ratio) })),
    inputQty,
  );

  const result = await prisma.$transaction(async (tx) => {
    // Consume every raw with the SAME atomic floor guard as movements.
    for (const [stockItemId, qty] of required) {
      await tx.stockBalance.upsert({
        where: { stockItemId_warehouseId: { stockItemId, warehouseId: warehouse.id } },
        update: {},
        create: { stockItemId, warehouseId: warehouse.id, quantity: 0 },
      });
      const affected = await tx.$executeRaw`
        UPDATE StockBalance
        SET quantity = quantity - ${qty}, updatedAt = CURRENT_TIMESTAMP(3)
        WHERE stockItemId = ${stockItemId} AND warehouseId = ${warehouse.id}
          AND quantity >= ${qty}`;
      if (affected === 0) throw new RecipeError("insufficient", stockItemId);
    }

    // Credit the blend output.
    await tx.stockBalance.upsert({
      where: {
        stockItemId_warehouseId: { stockItemId: recipe.outputStockItemId, warehouseId: warehouse.id },
      },
      update: {},
      create: {
        stockItemId: recipe.outputStockItemId,
        warehouseId: warehouse.id,
        quantity: 0,
      },
    });
    await tx.$executeRaw`
      UPDATE StockBalance
      SET quantity = quantity + ${input.outputQty}, updatedAt = CURRENT_TIMESTAMP(3)
      WHERE stockItemId = ${recipe.outputStockItemId} AND warehouseId = ${warehouse.id}`;

    // Batch number: date-prefixed sequential per day.
    const todayCount = await tx.productionBatch.count({
      where: { producedAt: { gte: startOfUtcDay() } },
    });
    const batchNo = `B-${new Date().toISOString().slice(0, 10)}-${String(todayCount + 1).padStart(3, "0")}`;

    const batch = await tx.productionBatch.create({
      data: {
        recipeId: recipe.id,
        warehouseId: warehouse.id,
        batchNo,
        inputQty,
        outputQty: input.outputQty,
        lossQty: input.lossQty,
        note: input.note ?? null,
        items: {
          create: [...required.entries()].map(([stockItemId, qty]) => ({ stockItemId, quantity: qty })),
        },
      },
      select: { id: true },
    });
    return { batchId: batch.id, batchNo };
  });

  const yieldPct = inputQty > 0 ? roundQty((input.outputQty / inputQty) * 100) : 0;
  await recordAudit({
    accountId: input.actorId ?? null,
    action: "production_batch_created",
    entity: "production_batch",
    entityId: result.batchId,
    after: {
      batchNo: result.batchNo,
      input: inputQty,
      output: input.outputQty,
      loss: input.lossQty,
      yieldPct,
    },
  });

  return {
    batchId: result.batchId,
    batchNo: result.batchNo,
    inputQty,
    outputQty: input.outputQty,
    lossQty: input.lossQty,
    yieldPct,
  };
}

function startOfUtcDay(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export async function listBatches(take = 50, skip = 0) {
  return prisma.productionBatch.findMany({
    orderBy: { producedAt: "desc" },
    take,
    skip,
    include: {
      recipe: { select: { code: true, nameEn: true } },
      warehouse: { select: { code: true } },
      items: {
        include: { stockItem: { select: { code: true, uom: { select: { code: true } } } } },
      },
    },
  });
}
