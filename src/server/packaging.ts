import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

/**
 * Packaging register (PLAN M5/M7 - mirrors product packaging.png).
 *
 *   Total Pic = bindu + gram + filter + other   (server-computed, never input)
 *   Balance   = previous row's balance + work − pay  (running dues, like the
 *               register sheet; computed in date order, never trusted)
 *
 * Stock (stock split 2026-12-17): an entry is MONEY + COUNTS ONLY. The two
 * movements it used to post are now owned by the menus that cause them -
 *
 *   biri handed to the packaging agent -> to_packaging   OUT (Agent Biri menu)
 *   packaged product received back     -> from_packaging IN  (was the Packaged
 *                                         Product batch receipt; that tab is
 *                                         gone 2026-12-21, so only historical
 *                                         rows remain)
 *
 * so an entry never moves stock and never needs a warehouse or source lines.
 * Counts are immutable once posted (the sheet is day-wise and other money
 * reads them); corrections are admin-only (data.correct) with before/after
 * in the audit log and a forward cascade of the running balance.
 */

export class PackagingError extends Error {
  constructor(
    public code:
      | "bad_date"
      | "bad_qty"
      | "missing"
      | "forbidden",
  ) {
    super(code);
    this.name = "PackagingError";
  }
}

const QTY = (v: number) => Math.round(v * 1000) / 1000;
const MONEY = (v: number) => Math.round(v * 100) / 100;

/** The four register columns; kept for the brand split an entry will record. */
type Brand = "bindu" | "gram" | "filter" | "other";

/** Conversion rates snapshotted onto every entry at posting time. */
export type ConversionConfig = {
  rates: Record<Brand, number>;
  /** Finished item each brand's packets are added as; null = not mapped. */
  items: Record<Brand, string | null>;
  /** Packet item a batch receipt is received under (Admin > Conversion). */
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

  const prev = await previousBalance(entryDate);
  const balance = MONEY(prev + input.work - input.payAmount);

  // One row per date (the sheet is day-wise); balance ordering depends on it.
  const clash = await prisma.packagingEntry.findFirst({ where: { entryDate }, select: { id: true } });
  if (clash) throw new PackagingError("bad_date");

  // Money + counts only: the biri OUT is posted by the Agent Biri menu's
  // assignment and the packaged IN by the Packaged Product menu's batch
  // receipt, so there is no stock movement - and nothing to roll back - here.
  const entry = await prisma.packagingEntry.create({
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
    },
  });
  return entry;
}

export type PackagingEntryFilters = {
  /** entryDate >= from (inclusive). */
  from?: Date;
  /** entryDate <= to (inclusive; end of day when the caller extends it). */
  to?: Date;
  /** Free text over the remarks. */
  q?: string;
};

function entryWhere(f: PackagingEntryFilters) {
  return {
    ...(f.from || f.to
      ? {
          entryDate: {
            ...(f.from ? { gte: f.from } : {}),
            ...(f.to ? { lte: f.to } : {}),
          },
        }
      : {}),
    ...(f.q ? { remarks: { contains: f.q } } : {}),
  };
}

export async function listPackagingEntries(
  take = 60,
  skip = 0,
  filters: PackagingEntryFilters = {},
) {
  return prisma.packagingEntry.findMany({
    where: entryWhere(filters),
    orderBy: { entryDate: "desc" },
    take,
    skip,
    include: { enteredBy: { select: { name: true } } },
  });
}

/** Row count matching listPackagingEntries' filters (pagination). */
export async function countPackagingEntries(filters: PackagingEntryFilters = {}): Promise<number> {
  return prisma.packagingEntry.count({ where: entryWhere(filters) });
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
