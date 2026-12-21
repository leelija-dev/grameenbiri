import type { Prisma } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { PAGE_SIZE } from "@/lib/paginate";

/**
 * Cross-week history for the agent page's three tabs (client request
 * 2026-12-21). The forms write ONE day at a time; these read the agent's
 * whole past back - newest first, one page at a time, optionally narrowed to
 * a date range and a free-text search ("the filter range or all").
 *
 * Every row carries its week's Sl. No. (`recordCode`): the week strip is
 * gone from the page, but WHICH sheet a row belongs to stays visible.
 *
 * Scoped by `weeklyRecord.agentId` - the same gate the rest of the agent
 * workspace uses - and the row shapes mirror `getRecordRows`, so the entry
 * page and the report read the same numbers.
 */

export type HistoryFilters = {
  /** Inclusive first day (YYYY-MM-DD parsed by the page). */
  from?: Date;
  /** Inclusive last day; extended to the end of that day here. */
  to?: Date;
  /** Free text over the note (and, for movements, the item). */
  q?: string;
  skip?: number;
  take?: number;
};

/** Inclusive day window: `from` at midnight through the END of `to`. */
function dateRange(filter: HistoryFilters) {
  if (!filter.from && !filter.to) return undefined;
  return {
    ...(filter.from ? { gte: filter.from } : {}),
    ...(filter.to ? { lte: new Date(filter.to.getTime() + 86_399_999) } : {}),
  };
}

function pageArgs(filter: HistoryFilters) {
  return { skip: filter.skip ?? 0, take: filter.take ?? PAGE_SIZE };
}

// ---------------------------------------------------------------------------
// Daily entries
// ---------------------------------------------------------------------------

export type EntryHistoryRow = {
  id: string;
  entryDate: Date;
  net: number;
  scrap: number;
  total: number;
  note: string | null;
  /** The owning week's Sl. No. */
  recordCode: string;
};

export async function listAgentEntries(
  agentId: string,
  filter: HistoryFilters = {},
): Promise<{ rows: EntryHistoryRow[]; total: number }> {
  const win = dateRange(filter);
  const where: Prisma.RegisterDailyEntryWhereInput = {
    weeklyRecord: { agentId },
    ...(win ? { entryDate: win } : {}),
    ...(filter.q ? { note: { contains: filter.q } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.registerDailyEntry.findMany({
      where,
      // One row per (agent, day), so the date alone is already unique; id is
      // only a deterministic tiebreak for equal dates across pages.
      orderBy: [{ entryDate: "desc" }, { id: "desc" }],
      ...pageArgs(filter),
      include: { weeklyRecord: { select: { recordCode: true } } },
    }),
    prisma.registerDailyEntry.count({ where }),
  ]);

  return {
    total,
    rows: rows.map((e) => ({
      id: e.id,
      entryDate: e.entryDate,
      net: Number(e.netQty),
      scrap: Number(e.scrapQty),
      total: Number(e.totalQty),
      note: e.note,
      recordCode: e.weeklyRecord.recordCode,
    })),
  };
}

// ---------------------------------------------------------------------------
// Raw material given
// ---------------------------------------------------------------------------

export type MovementHistoryRow = {
  id: string;
  kind: string;
  quantity: number;
  occurredAt: Date;
  note: string | null;
  correctedAt: Date | null;
  stockItem: { code: string; nameEn: string };
  recordCode: string;
};

export async function listAgentMovements(
  agentId: string,
  filter: HistoryFilters = {},
): Promise<{ rows: MovementHistoryRow[]; total: number }> {
  const win = dateRange(filter);
  const where: Prisma.RecordMovementWhereInput = {
    weeklyRecord: { agentId },
    ...(win ? { occurredAt: win } : {}),
    // Search the note OR the material, so "tobacco" finds the hand-overs
    // even when nobody wrote a remark.
    ...(filter.q
      ? {
          OR: [
            { note: { contains: filter.q } },
            {
              stockItem: {
                OR: [
                  { code: { contains: filter.q } },
                  { nameEn: { contains: filter.q } },
                  { nameBn: { contains: filter.q } },
                ],
              },
            },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.recordMovement.findMany({
      where,
      // Several rows can share a day; id (time-ordered cuid) breaks the tie
      // so paging never shows or hides a row twice.
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      ...pageArgs(filter),
      include: {
        stockItem: { select: { code: true, nameEn: true } },
        weeklyRecord: { select: { recordCode: true } },
      },
    }),
    prisma.recordMovement.count({ where }),
  ]);

  return {
    total,
    rows: rows.map((m) => ({
      id: m.id,
      kind: m.kind,
      quantity: Number(m.quantity),
      occurredAt: m.occurredAt,
      note: m.note,
      correctedAt: m.correctedAt,
      stockItem: m.stockItem,
      recordCode: m.weeklyRecord.recordCode,
    })),
  };
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export type PaymentHistoryRow = {
  id: string;
  kind: string;
  amount: number;
  paidOn: Date;
  note: string | null;
  recordCode: string;
};

export async function listAgentPayments(
  agentId: string,
  filter: HistoryFilters & { kind?: string } = {},
): Promise<{ rows: PaymentHistoryRow[]; total: number }> {
  const win = dateRange(filter);
  const where: Prisma.RecordPaymentWhereInput = {
    weeklyRecord: { agentId },
    ...(win ? { paidOn: win } : {}),
    ...(filter.kind ? { kind: filter.kind as "pre_adv" | "advance" | "payment" | "a_c_pay" } : {}),
    ...(filter.q ? { note: { contains: filter.q } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.recordPayment.findMany({
      where,
      orderBy: [{ paidOn: "desc" }, { id: "desc" }],
      ...pageArgs(filter),
      include: { weeklyRecord: { select: { recordCode: true } } },
    }),
    prisma.recordPayment.count({ where }),
  ]);

  return {
    total,
    rows: rows.map((p) => ({
      id: p.id,
      kind: p.kind,
      amount: Number(p.amount),
      paidOn: p.paidOn,
      note: p.note,
      recordCode: p.weeklyRecord.recordCode,
    })),
  };
}
