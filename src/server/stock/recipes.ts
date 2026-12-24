import type { RecipeStatus } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { isUniqueViolation, nextSequentialCode } from "@/server/codes";
import { applyMovement, StockError } from "./movements";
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
      | "already_reverted"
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
  /**
   * Omitted by the app (the dialog no longer collects it): the handle is
   * generated as the next free `RCP-###`. Tests/seeds may still pass one.
   */
  code?: string;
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

  const explicit = input.code?.trim() || null;
  if (explicit) {
    const existing = await prisma.recipe.findFirst({ where: { code: explicit, deletedAt: null } });
    if (existing) throw new RecipeError("duplicate");
  }

  // Uniqueness is [code, version] and soft-deleted rows keep both, so the
  // sequence reads EVERY recipe - never just the live ones. A generated code
  // is derived from the current max, hence the retry on a lost race (same
  // loop createAgent uses); an explicit code maps a unique violation to the
  // duplicate error it always meant.
  for (let attempt = 0; attempt < 3; attempt++) {
    const code =
      explicit ??
      nextSequentialCode(
        (await prisma.recipe.findMany({ select: { code: true } })).map((r) => r.code),
        "RCP",
      );

    try {
      const recipe = await prisma.recipe.create({
        data: {
          code,
          nameBn: input.nameBn,
          nameEn: input.nameEn,
          // Usable immediately: a recipe is active unless archived (client
          // call 2026-12-24 - there is no draft/activate hop).
          status: "active",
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
        after: { code, items: input.items, output: input.outputStockItemId },
      });
      return recipe;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      if (explicit) throw new RecipeError("duplicate");
      // Lost the race for the generated code - loop for the next free one.
    }
  }
  throw new RecipeError("duplicate");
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
    include: { items: true, outputStockItem: { select: { id: true, code: true, uomId: true } } },
  });
  if (!recipe) throw new RecipeError("missing");
  // Active unless archived: only a soft-deleted (archived) recipe is refused,
  // so a row nobody ever touched still runs a batch (client call 2026-12-24).
  if (recipe.status === "archived") throw new RecipeError("not_active");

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

  // UoM + code of every consumed raw, for the ledger rows the batch posts.
  const rawRows = await prisma.stockItem.findMany({
    where: { id: { in: [...required.keys()] } },
    select: { id: true, code: true, uomId: true },
  });
  const rawById = new Map(rawRows.map((r) => [r.id, r]));

  const result = await prisma.$transaction(async (tx) => {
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

    // The batch IS the ledger: one mix_out per raw consumed, one mix_in for
    // the blend output, stamped refType="batch"/refId=<batch id> so a revert
    // (and the Ledger tab) can find them. Balances move through the SAME
    // atomic floor guard as every other movement.
    const occurredAt = new Date();
    try {
      for (const [stockItemId, qty] of required) {
        if (qty <= 0) continue; // zero-qty movements are invalid
        const raw = rawById.get(stockItemId);
        await applyMovement(tx, {
          kind: "mix_out",
          direction: "out",
          itemId: stockItemId,
          itemCode: raw?.code ?? stockItemId,
          warehouseId: warehouse.id,
          qty,
          perLine: [{ uomId: raw?.uomId ?? "", qty, baseQty: qty }],
          enteredById: input.actorId ?? null,
          note: input.note ?? null,
          occurredAt,
          refType: "batch",
          refId: batch.id,
        });
      }
      await applyMovement(tx, {
        kind: "mix_in",
        direction: "in",
        itemId: recipe.outputStockItemId,
        itemCode: recipe.outputStockItem.code,
        warehouseId: warehouse.id,
        qty: input.outputQty,
        perLine: [
          {
            uomId: recipe.outputStockItem.uomId,
            qty: input.outputQty,
            baseQty: input.outputQty,
          },
        ],
        enteredById: input.actorId ?? null,
        note: input.note ?? null,
        occurredAt,
        refType: "batch",
        refId: batch.id,
      });
    } catch (e) {
      // The movement layer guards stock atomically; keep RecipeError's
      // contract for every caller (the recipes action maps only RecipeError).
      if (e instanceof StockError) throw new RecipeError("insufficient", e.message);
      throw e;
    }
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

export type RevertBatchInput = {
  batchId: string;
  actorId?: string | null;
  note?: string | null;
};

/** Batch ids already reverted (reverted badge on the Blend tab list). */
export async function listRevertedBatchIds(): Promise<Set<string>> {
  const rows = await prisma.stockMovement.findMany({
    where: { refType: "batch_revert" },
    select: { refId: true },
    distinct: ["refId"],
  });
  return new Set(rows.map((r) => r.refId).filter((id): id is string => id !== null));
}

/**
 * Revert a batch in one click: the exact opposite movements of the batch -
 * mix_out the blend output (atomic floor: fails cleanly if it was already
 * consumed), mix_in every raw back - all stamped refType="batch_revert" /
 * refId=<batch id>. A second revert is rejected (the stamp IS the guard, so
 * no schema change is needed), and the append-only ledger records both the
 * original batch and its undo.
 */
export async function revertBatch(input: RevertBatchInput): Promise<{ movementIds: string[]; batchNo: string }> {
  const batch = await prisma.productionBatch.findFirst({
    where: { id: input.batchId },
    include: {
      recipe: { select: { outputStockItemId: true, outputStockItem: { select: { code: true, uomId: true } } } },
      items: { select: { stockItemId: true, quantity: true } },
    },
  });
  if (!batch) throw new RecipeError("missing");

  const already = await prisma.stockMovement.findFirst({
    where: { refType: "batch_revert", refId: batch.id },
    select: { id: true },
  });
  if (already) throw new RecipeError("already_reverted");

  const rawRows = await prisma.stockItem.findMany({
    where: { id: { in: batch.items.map((i) => i.stockItemId) } },
    select: { id: true, code: true, uomId: true },
  });
  const rawById = new Map(rawRows.map((r) => [r.id, r]));
  const outputUomId = batch.recipe.outputStockItem.uomId;
  const outputQty = Number(batch.outputQty);
  const occurredAt = new Date();

  const movementIds = await prisma.$transaction(async (tx) => {
    const ids: string[] = [];
    try {
      const out = await applyMovement(tx, {
        kind: "mix_out",
        direction: "out",
        itemId: batch.recipe.outputStockItemId,
        itemCode: batch.recipe.outputStockItem.code,
        warehouseId: batch.warehouseId,
        qty: outputQty,
        perLine: [{ uomId: outputUomId, qty: outputQty, baseQty: outputQty }],
        enteredById: input.actorId ?? null,
        note: input.note ?? null,
        occurredAt,
        refType: "batch_revert",
        refId: batch.id,
      });
      ids.push(out.movementId);

      for (const item of batch.items) {
        const qty = Number(item.quantity);
        if (qty <= 0) continue;
        const raw = rawById.get(item.stockItemId);
        const back = await applyMovement(tx, {
          kind: "mix_in",
          direction: "in",
          itemId: item.stockItemId,
          itemCode: raw?.code ?? item.stockItemId,
          warehouseId: batch.warehouseId,
          qty,
          perLine: [{ uomId: raw?.uomId ?? "", qty, baseQty: qty }],
          enteredById: input.actorId ?? null,
          note: input.note ?? null,
          occurredAt,
          refType: "batch_revert",
          refId: batch.id,
        });
        ids.push(back.movementId);
      }
    } catch (e) {
      if (e instanceof StockError) throw new RecipeError("insufficient", e.message);
      throw e;
    }
    return ids;
  });

  await recordAudit({
    accountId: input.actorId ?? null,
    action: "production_batch_reverted",
    entity: "production_batch",
    entityId: batch.id,
    after: { batchNo: batch.batchNo, output: outputQty, raws: batch.items.length },
  });
  return { movementIds, batchNo: batch.batchNo };
}
