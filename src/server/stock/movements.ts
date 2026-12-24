import type { Prisma, StockMovementKind } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { sumMixedToBase, type ConversionEdge } from "./uom";

/**
 * Stock movement service (PLAN §5.2 / M3 / §6.3).
 *
 * Invariants enforced here:
 *  - Every balance change happens inside ONE transaction.
 *  - Outflows use an ATOMIC conditional UPDATE (quantity >= qty in the WHERE
 *    clause) - two concurrent staff cannot oversell; no read-then-write.
 *  - stock_movements rows are append-only (DB trigger backs this up).
 *  - Mixed-UoM input is converted to the item's base UoM; the original
 *    lines are preserved in `original` for display.
 */

/** Movement direction. `signed` = adjustment (positive in, negative out). */
const DIRECTION: Record<StockMovementKind, "in" | "out" | "signed"> = {
  opening: "in",
  purchase: "in",
  mix_in: "in",
  from_agent: "in",
  // Finished biri handed back by a field agent (Stock → Agent Biri menu).
  biri_received: "in",
  return: "in",
  // Packaged product coming back - the mirror of to_packaging. The batch
  // receipt that used to post it is gone (2026-12-21); a packaging entry
  // posts it directly instead (2026-12-23, client decision), so the kind is
  // live again and still never offered by hand.
  from_packaging: "in",
  mix_out: "out",
  to_agent: "out",
  to_packaging: "out",
  // Purchased goods handed back to the supplier (Raw Material purchase return).
  purchase_return: "out",
  adjustment: "signed",
};

export class StockError extends Error {
  constructor(
    public code:
      | "insufficient"
      | "no_path"
      | "empty"
      | "item_inactive"
      | "warehouse_missing"
      | "bad_qty",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "StockError";
  }
}

export type MovementLineInput = { uomId: string; qty: number };

export type CreateMovementInput = {
  kind: StockMovementKind;
  stockItemId: string;
  warehouseId: string;
  lines: MovementLineInput[];
  note?: string | null;
  occurredAt?: Date;
  enteredById?: string | null;
  /** Traceability stamp set at INSERT time (append-only: no later UPDATE). */
  refType?: string | null;
  refId?: string | null;
  /** Money for the line as entered (purchase receipts) - null for qty-only kinds. */
  lineAmount?: number | null;
};

async function loadEdges(itemId: string): Promise<{ global: ConversionEdge[]; byItem: ConversionEdge[] }> {
  const rows = await prisma.uomConversion.findMany({
    where: { OR: [{ stockItemId: null }, { stockItemId: itemId }] },
    select: { stockItemId: true, fromUomId: true, toUomId: true, factor: true },
  });
  const global: ConversionEdge[] = [];
  const byItem: ConversionEdge[] = [];
  for (const r of rows) {
    const edge: ConversionEdge = {
      stockItemId: r.stockItemId,
      fromUomId: r.fromUomId,
      toUomId: r.toUomId,
      factor: Number(r.factor),
    };
    (r.stockItemId === null ? global : byItem).push(edge);
  }
  return { global, byItem };
}

/** Validated, summed movement ready to apply inside a transaction. */
export type PreparedMovement = {
  kind: StockMovementKind;
  direction: "in" | "out" | "signed";
  itemId: string;
  itemCode: string;
  warehouseId: string;
  qty: number;
  perLine: { uomId: string; qty: number; baseQty: number }[];
  enteredById: string | null;
  note: string | null;
  occurredAt: Date;
  refType: string | null;
  refId: string | null;
  /** Money for the line as entered; carried to the row at INSERT time. */
  lineAmount?: number | null;
};

/** Load + validate + sum OUTSIDE the transaction (reads don't need locks). */
export async function prepareMovement(input: CreateMovementInput): Promise<PreparedMovement> {
  const direction = DIRECTION[input.kind];
  // An unknown kind would otherwise reach applyMovement with direction
  // undefined (taking the signed branch) and only fail when the database
  // rejected the enum value - a 500 instead of a usable error.
  if (!direction) throw new StockError("bad_qty");

  const item = await prisma.stockItem.findFirst({
    where: { id: input.stockItemId, deletedAt: null },
    select: { id: true, uomId: true, isActive: true, code: true },
  });
  if (!item || !item.isActive) throw new StockError("item_inactive");

  const warehouse = await prisma.warehouse.findFirst({
    where: { id: input.warehouseId, isActive: true },
    select: { id: true },
  });
  if (!warehouse) throw new StockError("warehouse_missing");

  const edges = await loadEdges(item.id);
  const summed = sumMixedToBase(input.lines, item.uomId, item.id, edges.global, edges.byItem);
  if ("error" in summed) {
    if (summed.error === "empty") throw new StockError("empty");
    if (summed.error === "bad_qty") throw new StockError("bad_qty");
    throw new StockError("no_path", summed.error);
  }

  const qty = summed.total;
  // isFinite first: NaN fails every comparison (NaN === 0 is false, NaN < 0 is
  // false), so without it a bad parse would sail through to the DB as NULL.
  if (!Number.isFinite(qty) || qty === 0) throw new StockError("bad_qty");
  if (direction !== "signed" && qty < 0) throw new StockError("bad_qty");
  if (summed.perLine.some((l) => !Number.isFinite(l.qty) || !Number.isFinite(l.baseQty))) {
    throw new StockError("bad_qty");
  }

  return {
    kind: input.kind,
    direction,
    itemId: item.id,
    itemCode: item.code,
    warehouseId: warehouse.id,
    qty,
    perLine: summed.perLine,
    enteredById: input.enteredById ?? null,
    note: input.note ?? null,
    occurredAt: input.occurredAt ?? new Date(),
    refType: input.refType ?? null,
    refId: input.refId ?? null,
    lineAmount: input.lineAmount ?? null,
  };
}

/**
 * Apply one prepared movement INSIDE a caller-owned transaction: balance
 * upsert + atomic conditional UPDATE + append-only movement row. The caller
 * decides the commit boundary (single movement, or a multi-item dispatch).
 */
export async function applyMovement(
  tx: Prisma.TransactionClient,
  p: PreparedMovement,
): Promise<{ movementId: string; newBalance: number }> {
  await tx.stockBalance.upsert({
    where: { stockItemId_warehouseId: { stockItemId: p.itemId, warehouseId: p.warehouseId } },
    update: {},
    create: { stockItemId: p.itemId, warehouseId: p.warehouseId, quantity: 0 },
  });

  let affected: number;
  if (p.direction === "in") {
    affected = await tx.$executeRaw`
      UPDATE StockBalance
      SET quantity = quantity + ${p.qty}, updatedAt = CURRENT_TIMESTAMP(3)
      WHERE stockItemId = ${p.itemId} AND warehouseId = ${p.warehouseId}`;
  } else if (p.direction === "out") {
    // Atomic oversell guard: the quantity floor lives IN the WHERE clause.
    affected = await tx.$executeRaw`
      UPDATE StockBalance
      SET quantity = quantity - ${p.qty}, updatedAt = CURRENT_TIMESTAMP(3)
      WHERE stockItemId = ${p.itemId} AND warehouseId = ${p.warehouseId}
        AND quantity >= ${p.qty}`;
  } else {
    affected = await tx.$executeRaw`
      UPDATE StockBalance
      SET quantity = quantity + ${p.qty}, updatedAt = CURRENT_TIMESTAMP(3)
      WHERE stockItemId = ${p.itemId} AND warehouseId = ${p.warehouseId}
        AND quantity + ${p.qty} >= 0`;
  }
  if (affected === 0) throw new StockError("insufficient");

  const movement = await tx.stockMovement.create({
    data: {
      kind: p.kind,
      stockItemId: p.itemId,
      warehouseId: p.warehouseId,
      quantity: p.qty,
      original: JSON.parse(JSON.stringify(p.perLine)) as Prisma.InputJsonValue,
      enteredById: p.enteredById,
      note: p.note,
      occurredAt: p.occurredAt,
      refType: p.refType,
      refId: p.refId,
      lineAmount: p.lineAmount ?? null,
    },
    select: { id: true },
  });

  const balance = await tx.stockBalance.findUniqueOrThrow({
    where: { stockItemId_warehouseId: { stockItemId: p.itemId, warehouseId: p.warehouseId } },
    select: { quantity: true },
  });
  return { movementId: movement.id, newBalance: Number(balance.quantity) };
}

/**
 * Create a movement + update the balance atomically. Throws StockError on
 * validation/insufficient stock (transaction rolled back).
 */
export async function createMovement(input: CreateMovementInput): Promise<{ movementId: string; newBalance: number }> {
  const prepared = await prepareMovement(input);
  const result = await prisma.$transaction((tx) => applyMovement(tx, prepared));

  await recordAudit({
    accountId: prepared.enteredById,
    action: "stock_movement_created",
    entity: "stock_movement",
    entityId: result.movementId,
    after: {
      kind: prepared.kind,
      item: prepared.itemCode,
      qty: prepared.qty,
      balance: result.newBalance,
    },
  });

  return result;
}

export type SetStockEntry = { warehouseId: string; quantity: number };

/** Storage precision of StockBalance.quantity - DECIMAL(18, 3). */
const QTY_SCALE = 1000;
const roundQty = (n: number): number => Math.round(n * QTY_SCALE) / QTY_SCALE;

/**
 * Set ABSOLUTE stock levels for one item across warehouses (the Items-page
 * stock modal).
 *
 * Each CHANGED warehouse is posted through the normal movement machinery -
 * `opening` for the first-ever stock of that pair, `adjustment` after that -
 * so the append-only ledger keeps matching the balances. Deltas are computed
 * from a fresh balance read INSIDE one transaction: a concurrent movement
 * cannot make the stored value drift from the requested target, and an
 * unchanged entry posts no movement at all (zero-qty movements are invalid).
 */
export async function setItemStock(input: {
  stockItemId: string;
  entries: SetStockEntry[];
  enteredById?: string | null;
}): Promise<{ itemCode: string; changed: number; movementIds: string[] }> {
  const item = await prisma.stockItem.findFirst({
    where: { id: input.stockItemId, deletedAt: null },
    select: { id: true, code: true, uomId: true, isActive: true },
  });
  if (!item || !item.isActive) throw new StockError("item_inactive");

  // Round targets to storage precision first: a target of 5.0001 would store
  // 5.000 anyway and re-post a 0.001 movement on every save.
  const targets = new Map<string, number>();
  for (const e of input.entries) {
    // isFinite BEFORE the sign check: NaN fails every comparison, so a junk
    // parse would otherwise sail through to the DB as an Invalid Decimal.
    if (!Number.isFinite(e.quantity) || e.quantity < 0) throw new StockError("bad_qty");
    targets.set(e.warehouseId, roundQty(e.quantity));
  }
  if (targets.size === 0) throw new StockError("empty");

  const warehouseIds = [...targets.keys()];
  const warehouses = await prisma.warehouse.findMany({
    where: { id: { in: warehouseIds }, isActive: true },
    select: { id: true },
  });
  if (warehouses.length !== warehouseIds.length) throw new StockError("warehouse_missing");

  const { movementIds } = await prisma.$transaction(async (tx) => {
    const balances = await tx.stockBalance.findMany({
      where: { stockItemId: item.id, warehouseId: { in: warehouseIds } },
      select: { warehouseId: true, quantity: true },
    });
    const current = new Map(balances.map((b) => [b.warehouseId, Number(b.quantity)]));

    // `opening` means "first stock ever" - true only while the pair has no
    // movement rows. Anything later corrects an existing trail.
    const seen = new Set(
      (
        await tx.stockMovement.findMany({
          where: { stockItemId: item.id, warehouseId: { in: warehouseIds } },
          select: { warehouseId: true },
          distinct: ["warehouseId"],
        })
      ).map((m) => m.warehouseId),
    );

    const ids: string[] = [];
    for (const [warehouseId, target] of targets) {
      const delta = roundQty(target - (current.get(warehouseId) ?? 0));
      if (delta === 0) continue; // unchanged: no movement noise
      const kind: StockMovementKind =
        !seen.has(warehouseId) && delta > 0 ? "opening" : "adjustment";
      const { movementId } = await applyMovement(tx, {
        kind,
        direction: kind === "opening" ? "in" : "signed",
        itemId: item.id,
        itemCode: item.code,
        warehouseId,
        qty: delta,
        // Base-UoM input: the modal types quantities in the item's own unit,
        // so no conversion edge is involved.
        perLine: [{ uomId: item.uomId, qty: delta, baseQty: delta }],
        enteredById: input.enteredById ?? null,
        note: null,
        occurredAt: new Date(),
        refType: null,
        refId: null,
      });
      ids.push(movementId);
    }
    return { movementIds: ids };
  });

  if (movementIds.length > 0) {
    await recordAudit({
      accountId: input.enteredById ?? null,
      action: "stock_levels_set",
      entity: "stock_item",
      entityId: item.id,
      after: {
        item: item.code,
        changed: movementIds.length,
        targets: Object.fromEntries(targets),
      },
    });
  }
  return { itemCode: item.code, changed: movementIds.length, movementIds };
}

export type MovementFilters = {
  stockItemId?: string;
  warehouseId?: string;
  kind?: StockMovementKind;
  /** Contextual ledger: one menu shows several kinds at once. */
  kinds?: StockMovementKind[];
  /** Only rows stamped by one posting flow (e.g. purchase_receipt). */
  refType?: string;
  /** Several posting flows at once (a batch and its revert). */
  refTypes?: string[];
  /** Only rows stamped with one refId (e.g. one receipt or one batch). */
  refId?: string;
  /** Several refIds at once - one query for a page of batches' movements. */
  refIdIn?: string[];
  /** occurredAt >= from (inclusive), for the Ledger tab date filter. */
  from?: Date;
  /** occurredAt <= to (inclusive, end of day when given a date). */
  to?: Date;
  /** Free text over the note OR the item (code and both names). */
  q?: string;
  take?: number;
  skip?: number;
};

function whereFor(filters: MovementFilters) {
  return {
    ...(filters.stockItemId ? { stockItemId: filters.stockItemId } : {}),
    ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
    ...(filters.kind ? { kind: filters.kind } : {}),
    ...(filters.kinds ? { kind: { in: filters.kinds } } : {}),
    ...(filters.refType ? { refType: filters.refType } : {}),
    ...(filters.refTypes ? { refType: { in: filters.refTypes } } : {}),
    ...(filters.refId ? { refId: filters.refId } : {}),
    ...(filters.refIdIn ? { refId: { in: filters.refIdIn } } : {}),
    ...(filters.from || filters.to
      ? {
          occurredAt: {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          },
        }
      : {}),
    ...(filters.q
      ? {
          OR: [
            { note: { contains: filters.q } },
            {
              stockItem: {
                OR: [
                  { code: { contains: filters.q } },
                  { nameEn: { contains: filters.q } },
                  { nameBn: { contains: filters.q } },
                ],
              },
            },
          ],
        }
      : {}),
  };
}

export async function listMovements(filters: MovementFilters = {}) {
  const rows = await prisma.stockMovement.findMany({
    where: whereFor(filters),
    orderBy: { occurredAt: "desc" },
    take: filters.take ?? 100,
    skip: filters.skip ?? 0,
    include: {
      stockItem: { select: { code: true, nameEn: true, nameBn: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
      enteredBy: { select: { name: true } },
    },
  });
  return withDisplayDates(rows);
}

/**
 * What a balance menu needs before it can render rows: an active warehouse,
 * active items overall, and active items of the kinds it shows. Together with
 * `balanceEmptyText` this names the real reason a balance list is empty.
 */
export async function balanceSetup(kinds: readonly string[]): Promise<{
  hasWarehouse: boolean;
  itemCount: number;
  kindCount: number;
}> {
  const [warehouses, items] = await Promise.all([
    prisma.warehouse.count({ where: { isActive: true } }),
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true },
      select: { kind: true },
    }),
  ]);
  return {
    hasWarehouse: warehouses > 0,
    itemCount: items.length,
    kindCount: items.filter((i) => kinds.includes(i.kind)).length,
  };
}

/**
 * The date a movement row should SHOW - `occurredAt` for everything except a
 * daily entry's stock postings.
 *
 * Those postings keep `occurredAt = when the save ran` in the database, on
 * purpose: reports and payment history read that timestamp and must not move
 * when a sheet date is corrected. But the assign picker and the ledgers have
 * to read like the SHEET - an entry written for 24 Nov and saved on the 23rd
 * shows "2026-11-24" here, never the save day.
 */
async function withDisplayDates<
  T extends { refType: string | null; refId: string | null; occurredAt: Date },
>(rows: T[]): Promise<(T & { displayDate: Date })[]> {
  const entryIds = [
    ...new Set(
      rows
        .filter((r) => r.refType?.startsWith("daily_entry:") && r.refId)
        .map((r) => r.refId as string),
    ),
  ];
  if (entryIds.length === 0) return rows.map((r) => ({ ...r, displayDate: r.occurredAt }));

  const entries = await prisma.registerDailyEntry.findMany({
    where: { id: { in: entryIds } },
    select: { id: true, entryDate: true },
  });
  const byId = new Map(entries.map((e) => [e.id, e.entryDate]));
  // A posting whose entry row is gone (never happens - they commit together)
  // falls back to the timestamp rather than showing nothing.
  return rows.map((r) => ({ ...r, displayDate: (r.refId ? byId.get(r.refId) : undefined) ?? r.occurredAt }));
}

/** Row count matching listMovements' filters (pagination for the ledgers). */
export async function countMovements(filters: MovementFilters = {}): Promise<number> {
  return prisma.stockMovement.count({ where: whereFor(filters) });
}

export type BalanceRow = {
  stockItemId: string;
  itemCode: string;
  itemNameEn: string;
  itemNameBn: string;
  uomCode: string;
  kind: string;
  reorderLevel: number | null;
  warehouseId: string;
  warehouseCode: string;
  quantity: number;
};

/** Balance matrix: every item × every active warehouse (0-filled). */
export async function listBalances(): Promise<BalanceRow[]> {
  const [items, warehouses, balances] = await Promise.all([
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      include: { uom: { select: { code: true } } },
    }),
    prisma.warehouse.findMany({ where: { isActive: true }, orderBy: { code: "asc" } }),
    prisma.stockBalance.findMany({ select: { stockItemId: true, warehouseId: true, quantity: true } }),
  ]);
  const map = new Map(balances.map((b) => [`${b.stockItemId}>${b.warehouseId}`, Number(b.quantity)]));
  const rows: BalanceRow[] = [];
  for (const item of items) {
    for (const wh of warehouses) {
      rows.push({
        stockItemId: item.id,
        itemCode: item.code,
        itemNameEn: item.nameEn,
        itemNameBn: item.nameBn,
        uomCode: item.uom.code,
        kind: item.kind,
        reorderLevel: item.reorderLevel === null ? null : Number(item.reorderLevel),
        warehouseId: wh.id,
        warehouseCode: wh.code,
        quantity: map.get(`${item.id}>${wh.id}`) ?? 0,
      });
    }
  }
  return rows;
}
