import type { StockItemKind } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { isUniqueViolation, nextSequentialCode } from "@/server/codes";

/**
 * Stock item service (PLAN §5.2 / M3).
 *
 * consumptionPerPic ("amount needed for one biri") is admin-editable and
 * every change writes a StockItemRate history row with effectiveFrom = now,
 * so past records recompute exactly as recorded - never against the
 * current rate.
 */

export class ItemError extends Error {
  constructor(
    public code: "duplicate" | "missing" | "bad_uom" | "bad_rate" | "bad_recipe",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ItemError";
  }
}

export type CreateItemInput = {
  /**
   * Omitted by the app (the dialog no longer collects it): the handle is
   * generated as the next free `ITM-###`. Tests/seeds may still pass one.
   */
  code?: string;
  nameBn: string;
  nameEn: string;
  uomId: string;
  kind: StockItemKind;
  /** Required (and must be a draft/active recipe) when kind = blend. */
  recipeId?: string | null;
  reorderLevel?: number | null;
  consumptionPerPic?: number | null;
  actorId?: string | null;
};

/** A recipe as referenced by an item: id + human identity for the audit row. */
type RecipeRef = { id: string; code: string; version: number };

/**
 * The recipe a blend item must name (PLAN: kind = blend => recipe required).
 *
 * Every OTHER kind stores none, whatever the caller passed - the column is
 * only meaningful for blends. A recipe qualifies while it is not deleted and
 * still draft/active: archived recipes are retired definitions and must not
 * be attached to new or edited items.
 */
async function resolveRecipe(
  kind: StockItemKind,
  recipeId: string | null | undefined,
): Promise<RecipeRef | null> {
  if (kind !== "blend") return null;
  if (!recipeId) throw new ItemError("bad_recipe");
  const recipe = await prisma.recipe.findFirst({
    where: { id: recipeId, deletedAt: null, status: { in: ["draft", "active"] } },
    select: { id: true, code: true, version: true },
  });
  if (!recipe) throw new ItemError("bad_recipe");
  return recipe;
}

export async function createItem(input: CreateItemInput) {
  const explicit = input.code?.trim() || null;
  // An explicit code keeps the old contract - checked up front, unique
  // violation = duplicate. A generated one is derived from the CURRENT max,
  // so two concurrent creates can pick the same one: recompute and retry
  // (the same loop createAgent uses).
  if (explicit) {
    const existing = await prisma.stockItem.findUnique({ where: { code: explicit } });
    if (existing) throw new ItemError("duplicate");
  }

  const uom = await prisma.uom.findUnique({ where: { id: input.uomId } });
  if (!uom) throw new ItemError("bad_uom");
  const recipe = await resolveRecipe(input.kind, input.recipeId);
  // isFinite BEFORE the sign check: NaN fails every comparison, so a
  // non-numeric entry would otherwise reach Prisma as an Invalid Decimal and
  // surface as a 500 instead of err=rate.
  if (input.reorderLevel != null && !Number.isFinite(input.reorderLevel)) {
    throw new ItemError("bad_rate");
  }
  if (input.consumptionPerPic != null && !Number.isFinite(input.consumptionPerPic)) {
    throw new ItemError("bad_rate");
  }
  if (input.consumptionPerPic != null && input.consumptionPerPic < 0) throw new ItemError("bad_rate");

  for (let attempt = 0; attempt < 3; attempt++) {
    // Every code, soft-deleted rows included: they keep their unique code
    // forever, so skipping them would mint a code the index rejects.
    const code =
      explicit ??
      nextSequentialCode(
        (await prisma.stockItem.findMany({ select: { code: true } })).map((i) => i.code),
        "ITM",
      );

    try {
      const item = await prisma.$transaction(async (tx) => {
        const created = await tx.stockItem.create({
          data: {
            code,
            nameBn: input.nameBn,
            nameEn: input.nameEn,
            uomId: input.uomId,
            kind: input.kind,
            recipeId: recipe?.id ?? null,
            reorderLevel: input.reorderLevel ?? null,
            consumptionPerPic: input.consumptionPerPic ?? null,
          },
        });
        if (input.consumptionPerPic != null) {
          await tx.stockItemRate.create({
            data: {
              stockItemId: created.id,
              consumptionPerPic: input.consumptionPerPic,
              createdById: input.actorId ?? null,
            },
          });
        }
        return created;
      });

      await recordAudit({
        accountId: input.actorId ?? null,
        action: "stock_item_created",
        entity: "stock_item",
        entityId: item.id,
        after: { code, kind: input.kind, uomId: input.uomId, recipeId: item.recipeId },
      });
      return item;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      if (explicit) throw new ItemError("duplicate");
      // Lost the race for the generated code - loop for the next free one.
    }
  }
  throw new ItemError("duplicate");
}

export type UpdateItemInput = {
  id: string;
  nameBn?: string;
  nameEn?: string;
  reorderLevel?: number | null;
  /** undefined = unchanged; null = clear; number = set (+ history row). */
  consumptionPerPic?: number | null;
  /**
   * undefined = unchanged; otherwise re-validated against kind: a blend item
   * must name a draft/active recipe, any other kind is forced back to null.
   * Every change is logged as its own audit row (stock_item_recipe_changed).
   */
  recipeId?: string | null;
  isActive?: boolean;
  actorId?: string | null;
};

export async function updateItem(input: UpdateItemInput) {
  const current = await prisma.stockItem.findFirst({
    where: { id: input.id, deletedAt: null },
    select: { id: true, code: true, kind: true, recipeId: true, consumptionPerPic: true },
  });
  if (!current) throw new ItemError("missing");
  if (input.reorderLevel != null && !Number.isFinite(input.reorderLevel)) {
    throw new ItemError("bad_rate");
  }
  if (input.consumptionPerPic != null && !Number.isFinite(input.consumptionPerPic)) {
    throw new ItemError("bad_rate");
  }
  if (input.consumptionPerPic != null && input.consumptionPerPic < 0) throw new ItemError("bad_rate");

  // kind is immutable (the dialog disables it while editing), so current.kind
  // is the rule the submitted recipe must satisfy.
  const nextRecipe =
    input.recipeId === undefined ? undefined : await resolveRecipe(current.kind, input.recipeId);
  const recipeChanged =
    nextRecipe !== undefined && (current.recipeId ?? null) !== (nextRecipe?.id ?? null);
  // Previous recipe identity for the history row: a deleted/archived recipe
  // is still readable by id, so the old definition stays justifiable.
  const prevRecipe =
    recipeChanged && current.recipeId
      ? await prisma.recipe.findUnique({
          where: { id: current.recipeId },
          select: { id: true, code: true, version: true },
        })
      : null;

  const rateChanged =
    input.consumptionPerPic !== undefined &&
    Number(current.consumptionPerPic ?? -1) !== input.consumptionPerPic;

  const item = await prisma.$transaction(async (tx) => {
    const updated = await tx.stockItem.update({
      where: { id: input.id },
      data: {
        ...(input.nameBn !== undefined ? { nameBn: input.nameBn } : {}),
        ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
        ...(input.reorderLevel !== undefined ? { reorderLevel: input.reorderLevel } : {}),
        ...(input.consumptionPerPic !== undefined
          ? { consumptionPerPic: input.consumptionPerPic }
          : {}),
        ...(nextRecipe !== undefined ? { recipeId: nextRecipe?.id ?? null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    // Rate history: effective-dated row on EVERY change (PLAN §5.2).
    if (rateChanged && input.consumptionPerPic != null) {
      await tx.stockItemRate.create({
        data: {
          stockItemId: input.id,
          consumptionPerPic: input.consumptionPerPic,
          createdById: input.actorId ?? null,
        },
      });
    }
    return updated;
  });

  // Blend recipe changes get their own row so the previous blend definition
  // can be justified later without reading through every stock_item_updated.
  if (recipeChanged) {
    await recordAudit({
      accountId: input.actorId ?? null,
      action: "stock_item_recipe_changed",
      entity: "stock_item",
      entityId: input.id,
      before: {
        recipeId: current.recipeId ?? null,
        recipeCode: prevRecipe?.code ?? null,
        recipeVersion: prevRecipe?.version ?? null,
      },
      after: {
        recipeId: nextRecipe?.id ?? null,
        recipeCode: nextRecipe?.code ?? null,
        recipeVersion: nextRecipe?.version ?? null,
      },
    });
  }

  await recordAudit({
    accountId: input.actorId ?? null,
    action: "stock_item_updated",
    entity: "stock_item",
    entityId: input.id,
    before: { consumptionPerPic: current.consumptionPerPic, recipeId: current.recipeId },
    after: {
      consumptionPerPic: input.consumptionPerPic,
      isActive: input.isActive,
      rateChanged,
      ...(nextRecipe !== undefined ? { recipeId: nextRecipe?.id ?? null } : {}),
    },
  });
  return item;
}

export async function listItems(opts: { includeInactive?: boolean } = {}) {
  return prisma.stockItem.findMany({
    where: { deletedAt: null, ...(opts.includeInactive ? {} : { isActive: true }) },
    orderBy: { code: "asc" },
    include: {
      uom: { select: { id: true, code: true, nameEn: true } },
      rates: { orderBy: { effectiveFrom: "desc" }, take: 5 },
    },
  });
}

/** Active, non-deleted items. Used to tell "no items" from "no warehouse". */
export async function countActiveItems(): Promise<number> {
  return prisma.stockItem.count({ where: { deletedAt: null, isActive: true } });
}

/**
 * Items at/below their reorder level (dashboard KPI).
 *
 * An item is LOW when its SMALLEST warehouse balance is at or below the
 * level - the same rule as the per-row badge on /stock and in the exports,
 * counted once per item instead of once per item x warehouse row.
 *
 * An item with NO balance row yet counts as stock 0: a brand-new item with a
 * reorder level is low stock until its first movement, which is what
 * listBalances() already shows on the page (0-filled matrix).
 */
export async function countLowStockItems(): Promise<number> {
  const rows = await prisma.$queryRaw<[{ c: bigint }]>`
    SELECT COUNT(*) AS c
    FROM StockItem si
    WHERE si.reorderLevel IS NOT NULL
      AND si.deletedAt IS NULL
      AND si.isActive = 1
      AND COALESCE(
        (SELECT MIN(sb.quantity) FROM StockBalance sb WHERE sb.stockItemId = si.id),
        0
      ) <= si.reorderLevel`;
  return Number(rows[0]?.c ?? 0);
}

/** One row of the dashboard's "Needs attention" panel. */
export type LowStockRow = {
  id: string;
  code: string;
  nameBn: string;
  nameEn: string;
  reorderLevel: number;
  /** Smallest warehouse balance; an item with no balance row is 0. */
  qty: number;
};

/**
 * The worst `take` low-stock items - the list behind the count above.
 *
 * Same rule as countLowStockItems() (smallest warehouse balance, missing
 * balance row = 0), sorted by how far BELOW the level each item sits so the
 * panel shows the most urgent first. Returns plain numbers: the raw query
 * hands back DECIMAL/DECIMAL-as-string values that JSX must not format.
 */
export async function listLowStockItems(take = 5): Promise<LowStockRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      code: string;
      nameBn: string;
      nameEn: string;
      reorderLevel: string | number;
      qty: string | number;
    }>
  >`
    SELECT si.id,
           si.code,
           si.nameBn,
           si.nameEn,
           si.reorderLevel,
           COALESCE(
             (SELECT MIN(sb.quantity) FROM StockBalance sb WHERE sb.stockItemId = si.id),
             0
           ) AS qty
    FROM StockItem si
    WHERE si.reorderLevel IS NOT NULL
      AND si.deletedAt IS NULL
      AND si.isActive = 1
      AND COALESCE(
        (SELECT MIN(sb.quantity) FROM StockBalance sb WHERE sb.stockItemId = si.id),
        0
      ) <= si.reorderLevel
    ORDER BY (COALESCE(
               (SELECT MIN(sb.quantity) FROM StockBalance sb WHERE sb.stockItemId = si.id),
               0
             ) - si.reorderLevel) ASC,
             si.code ASC
    LIMIT ${take}`;

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    nameBn: r.nameBn,
    nameEn: r.nameEn,
    reorderLevel: Number(r.reorderLevel),
    qty: Number(r.qty),
  }));
}

export async function getRateHistory(stockItemId: string) {
  return prisma.stockItemRate.findMany({
    where: { stockItemId },
    orderBy: { effectiveFrom: "desc" },
    take: 50,
    include: { createdBy: { select: { name: true } } },
  });
}
