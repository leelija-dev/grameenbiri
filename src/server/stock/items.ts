import type { StockItemKind } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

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
    public code: "duplicate" | "missing" | "bad_uom" | "bad_rate",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ItemError";
  }
}

export type CreateItemInput = {
  code: string;
  nameBn: string;
  nameEn: string;
  uomId: string;
  kind: StockItemKind;
  reorderLevel?: number | null;
  consumptionPerPic?: number | null;
  actorId?: string | null;
};

export async function createItem(input: CreateItemInput) {
  const existing = await prisma.stockItem.findUnique({ where: { code: input.code } });
  if (existing) throw new ItemError("duplicate");

  const uom = await prisma.uom.findUnique({ where: { id: input.uomId } });
  if (!uom) throw new ItemError("bad_uom");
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

  const item = await prisma.$transaction(async (tx) => {
    const created = await tx.stockItem.create({
      data: {
        code: input.code,
        nameBn: input.nameBn,
        nameEn: input.nameEn,
        uomId: input.uomId,
        kind: input.kind,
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
    after: { code: input.code, kind: input.kind, uomId: input.uomId },
  });
  return item;
}

export type UpdateItemInput = {
  id: string;
  nameBn?: string;
  nameEn?: string;
  reorderLevel?: number | null;
  /** undefined = unchanged; null = clear; number = set (+ history row). */
  consumptionPerPic?: number | null;
  isActive?: boolean;
  actorId?: string | null;
};

export async function updateItem(input: UpdateItemInput) {
  const current = await prisma.stockItem.findFirst({
    where: { id: input.id, deletedAt: null },
    select: { id: true, code: true, consumptionPerPic: true },
  });
  if (!current) throw new ItemError("missing");
  if (input.reorderLevel != null && !Number.isFinite(input.reorderLevel)) {
    throw new ItemError("bad_rate");
  }
  if (input.consumptionPerPic != null && !Number.isFinite(input.consumptionPerPic)) {
    throw new ItemError("bad_rate");
  }
  if (input.consumptionPerPic != null && input.consumptionPerPic < 0) throw new ItemError("bad_rate");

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

  await recordAudit({
    accountId: input.actorId ?? null,
    action: "stock_item_updated",
    entity: "stock_item",
    entityId: input.id,
    before: { consumptionPerPic: current.consumptionPerPic },
    after: {
      consumptionPerPic: input.consumptionPerPic,
      isActive: input.isActive,
      rateChanged,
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

export async function getRateHistory(stockItemId: string) {
  return prisma.stockItemRate.findMany({
    where: { stockItemId },
    orderBy: { effectiveFrom: "desc" },
    take: 50,
    include: { createdBy: { select: { name: true } } },
  });
}
