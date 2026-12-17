import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement } from "@/server/stock/movements";

/**
 * Packaging register (PLAN M5/M7 - mirrors product packaging.png).
 *
 *   Total Pic = bindu + gram + filter + other   (server-computed, never input)
 *   Balance   = previous row's balance + work − pay  (running dues, like the
 *               register sheet; computed in date order, never trusted)
 *
 * Stock (packaging <-> warehouse): an entry is also a stock transaction -
 *
 *   source lines  -> to_packaging   OUT of the warehouse
 *                    (the finished biri received from agents that gets packed)
 *   their total   -> from_packaging IN  under the configured packet item
 *                    (no brand split is recorded yet: one IN line for the
 *                    whole draw, item set on /admin/conversion)
 *
 * The source lines ARE the requirement - their total is whatever was typed,
 * so there is nothing to reconcile them against. A brand split (one IN line
 * per brand, biri drawn = packets x rate) is a later, additive change: the
 * per-brand rates and item mappings are already stored.
 *
 * Everything is posted in ONE transaction: if any line cannot be applied
 * (insufficient stock above all), no entry and no movement are written.
 *
 * Staff entries are create-only; corrections are admin-only (data.correct)
 * with before/after in the audit log. Counts/rates/sources are immutable once
 * posted - the stock has already moved, so a correction is limited to money.
 */

export class PackagingError extends Error {
  constructor(
    public code:
      | "bad_date"
      | "bad_qty"
      | "missing"
      | "forbidden"
      | "bad_source"
      | "bad_output"
      | "conversion_missing",
  ) {
    super(code);
    this.name = "PackagingError";
  }
}

const QTY = (v: number) => Math.round(v * 1000) / 1000;
const MONEY = (v: number) => Math.round(v * 100) / 100;

/** The four register columns; kept for the brand split an entry will record. */
type Brand = "bindu" | "gram" | "filter" | "other";

export type PackagingSourceLine = {
  stockItemId: string;
  warehouseId: string;
  /** Quantity in the source item's BASE uom. */
  quantity: number;
};

/** Conversion config every packaging entry computes its stock draw from. */
export type ConversionConfig = {
  rates: Record<Brand, number>;
  /** Finished item each brand's packets are added as; null = not mapped. */
  items: Record<Brand, string | null>;
  /** Packet item the whole draw is added back as while no split is recorded. */
  outputItemId: string | null;
};

export async function getConversionConfig(): Promise<ConversionConfig> {
  const s = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
  return {
    rates: {
      bindu: Number(s.binduBiriPerPacket),
      gram: Number(s.gramBiriPerPacket),
      filter: Number(s.filterBiriPerPacket),
      other: Number(s.otherBiriPerPacket),
    },
    items: {
      bindu: s.binduItemId,
      gram: s.gramItemId,
      filter: s.filterItemId,
      other: s.otherItemId,
    },
    outputItemId: s.packagingOutputItemId,
  };
}

export type PackagingInput = {
  entryDateIso: string;
  bindu: number;
  gram: number;
  filter: number;
  other: number;
  bag: number;
  work: number;
  payDateIso?: string | null;
  payAmount: number;
  remarks?: string | null;
  /** Warehouse the packaged product is added to (one per entry). */
  outputWarehouseId: string;
  /** Finished biri drawn OUT of these lines; their total is posted back IN. */
  sources: PackagingSourceLine[];
  actorId: string;
};

async function previousBalance(entryDate: Date, excludeId?: string): Promise<number> {
  const prev = await prisma.packagingEntry.findFirst({
    where: {
      entryDate: { lt: entryDate },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    orderBy: { entryDate: "desc" },
    select: { balance: true },
  });
  return prev ? Number(prev.balance) : 0;
}

export async function createPackagingEntry(input: PackagingInput) {
  const entryDate = new Date(input.entryDateIso);
  if (Number.isNaN(entryDate.getTime())) throw new PackagingError("bad_date");
  for (const v of [input.bindu, input.gram, input.filter, input.other, input.bag, input.work, input.payAmount]) {
    if (!Number.isFinite(v) || v < 0) throw new PackagingError("bad_qty");
  }

  // Brand counts are no longer asked for: they stay 0 on a new row (the
  // register keeps its columns for the brand split that comes later).
  const totalPic = QTY(input.bindu + input.gram + input.filter + input.other);

  const config = await getConversionConfig();

  // --- source lines: the finished biri drawn OUT. They ARE the requirement,
  // so their total is simply what was typed - nothing to reconcile.
  let drawn = 0;
  for (const line of input.sources) {
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) throw new PackagingError("bad_qty");
    if (!line.stockItemId || !line.warehouseId) throw new PackagingError("bad_source");
    drawn += line.quantity;
  }
  drawn = QTY(drawn);

  // --- output: ONE line back IN under the configured packet item, for the
  // whole draw. Nothing to post when no stock was taken (a money-only row).
  const outputs: { qty: number; itemId: string }[] = [];
  if (drawn > 0) {
    const itemId = config.outputItemId;
    if (!itemId) throw new PackagingError("conversion_missing");
    // Packets have to land somewhere; without a warehouse the IN movement has
    // no home (prepareMovement would only say "warehouse missing" later).
    if (!input.outputWarehouseId) throw new PackagingError("bad_output");
    outputs.push({ qty: drawn, itemId });
  }

  const prev = await previousBalance(entryDate);
  const balance = MONEY(prev + input.work - input.payAmount);

  // One row per date (the sheet is day-wise); balance ordering depends on it.
  const clash = await prisma.packagingEntry.findFirst({ where: { entryDate }, select: { id: true } });
  if (clash) throw new PackagingError("bad_date");

  // --- prepare every movement BEFORE the transaction (reads take no locks).
  // Quantities are held in each item's own base uom, so one line in that unit
  // converts as identity - no conversion path is needed.
  const itemIds = [
    ...new Set([...input.sources.map((s) => s.stockItemId), ...outputs.map((o) => o.itemId)]),
  ];
  const items = await prisma.stockItem.findMany({
    where: { id: { in: itemIds }, deletedAt: null },
    select: { id: true, uomId: true },
  });
  if (items.length !== itemIds.length) throw new PackagingError("bad_source");
  const uomById = new Map(items.map((i) => [i.id, i.uomId]));

  const sourceMoves = await Promise.all(
    input.sources.map((line) =>
      prepareMovement({
        kind: "to_packaging",
        stockItemId: line.stockItemId,
        warehouseId: line.warehouseId,
        lines: [{ uomId: uomById.get(line.stockItemId)!, qty: line.quantity }],
        enteredById: input.actorId,
        note: `packaging ${input.entryDateIso}`,
        occurredAt: entryDate,
        refType: "packaging_entry",
      }),
    ),
  );
  const outputMoves = await Promise.all(
    outputs.map((o) =>
      prepareMovement({
        kind: "from_packaging",
        stockItemId: o.itemId,
        warehouseId: input.outputWarehouseId,
        lines: [{ uomId: uomById.get(o.itemId)!, qty: o.qty }],
        enteredById: input.actorId,
        note: `packaging ${input.entryDateIso}`,
        occurredAt: entryDate,
        refType: "packaging_entry",
      }),
    ),
  );

  // --- one transaction: entry + every movement. applyMovement's atomic
  // `quantity >= qty` guard throws StockError("insufficient") and rolls the
  // WHOLE thing back, so a short warehouse can never leave a half-posted day.
  const { entry, movementIds } = await prisma.$transaction(async (tx) => {
    const created = await tx.packagingEntry.create({
      data: {
        entryDate,
        bindu: input.bindu,
        gram: input.gram,
        filter: input.filter,
        other: input.other,
        totalPic,
        rateBindu: config.rates.bindu,
        rateGram: config.rates.gram,
        rateFilter: config.rates.filter,
        rateOther: config.rates.other,
        bag: input.bag,
        work: input.work,
        payDate: input.payDateIso ? new Date(input.payDateIso) : null,
        payAmount: input.payAmount,
        balance,
        remarks: input.remarks ?? null,
        enteredById: input.actorId,
      },
    });

    const ids: string[] = [];
    for (const prepared of sourceMoves) {
      const applied = await applyMovement(tx, { ...prepared, refId: created.id });
      ids.push(applied.movementId);
    }
    for (const prepared of outputMoves) {
      const applied = await applyMovement(tx, { ...prepared, refId: created.id });
      ids.push(applied.movementId);
    }
    return { entry: created, movementIds: ids };
  });

  await recordAudit({
    accountId: input.actorId,
    action: "packaging_entry_created",
    entity: "packaging_entry",
    entityId: entry.id,
    after: {
      entryDate: input.entryDateIso,
      totalPic,
      work: input.work,
      pay: input.payAmount,
      balance,
      sourcesTotal: drawn,
      sources: input.sources.map((s) => ({ item: s.stockItemId, wh: s.warehouseId, qty: s.quantity })),
      outputs: outputs.map((o) => ({ item: o.itemId, qty: o.qty })),
      movements: movementIds,
    },
  });
  return entry;
}

export async function listPackagingEntries(take = 60, skip = 0) {
  return prisma.packagingEntry.findMany({
    orderBy: { entryDate: "desc" },
    take,
    skip,
    include: { enteredBy: { select: { name: true } } },
  });
}

/** Admin-only correction (data.correct): recompute totals, audit before/after. */
export async function correctPackagingEntry(
  id: string,
  patch: Partial<PackagingInput>,
  actorId: string,
) {
  const current = await prisma.packagingEntry.findUnique({ where: { id } });
  if (!current) throw new PackagingError("missing");

  const entryDate = patch.entryDateIso ? new Date(patch.entryDateIso) : current.entryDate;
  // Same guard as createPackagingEntry: without it an unparseable date in a
  // correction reaches Prisma as an Invalid Date and surfaces as a 500
  // instead of the err=date the action already knows how to report.
  if (Number.isNaN(entryDate.getTime())) throw new PackagingError("bad_date");
  const bindu = patch.bindu ?? Number(current.bindu);
  const gram = patch.gram ?? Number(current.gram);
  const filter = patch.filter ?? Number(current.filter);
  const other = patch.other ?? Number(current.other);
  const bag = patch.bag ?? Number(current.bag);
  const work = patch.work ?? Number(current.work);
  const payAmount = patch.payAmount ?? Number(current.payAmount);

  const totalPic = QTY(bindu + gram + filter + other);
  const prev = await previousBalance(entryDate, id);
  const balance = MONEY(prev + work - payAmount);

  // Correction + forward cascade commit together: a mid-walk failure must
  // not leave later running balances half-updated.
  const { updated, cascaded } = await prisma.$transaction(async (tx) => {
    const u = await tx.packagingEntry.update({
      where: { id },
      data: {
        entryDate,
        bindu, gram, filter, other, totalPic, bag, work, payAmount,
        payDate: patch.payDateIso !== undefined ? (patch.payDateIso ? new Date(patch.payDateIso) : null) : current.payDate,
        balance,
        remarks: patch.remarks !== undefined ? patch.remarks : current.remarks,
      },
    });

    // Cascade: later rows' running balances depend on this one.
    let cursor = balance;
    const later = await tx.packagingEntry.findMany({
      where: { entryDate: { gt: entryDate } },
      orderBy: { entryDate: "asc" },
    });
    for (const row of later) {
      cursor = MONEY(cursor + Number(row.work) - Number(row.payAmount));
      await tx.packagingEntry.update({
        where: { id: row.id },
        data: { balance: cursor },
      });
    }
    return { updated: u, cascaded: later.length };
  });

  await recordAudit({
    accountId: actorId,
    action: "packaging_entry_corrected",
    entity: "packaging_entry",
    entityId: id,
    before: {
      bindu: Number(current.bindu), gram: Number(current.gram), filter: Number(current.filter),
      other: Number(current.other), work: Number(current.work), pay: Number(current.payAmount),
      totalPic: Number(current.totalPic), balance: Number(current.balance),
    },
    after: { bindu, gram, filter, other, work, pay: payAmount, totalPic, balance, cascaded },
  });
  return updated;
}
