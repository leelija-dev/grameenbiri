import type { Prisma } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement, StockError } from "@/server/stock/movements";
import { computeFooter, recordCodeFor, weekBounds, type FooterResult, type MaterialInput } from "./formulas";

/**
 * The agent's weekly sheet data (PLAN §5.3 / M4) - the spreadsheet's heart,
 * reached from the agent page instead of a register book.
 *
 * Weeks NEVER freeze (client decision 2026-12-19): no final-save, no close,
 * no reopen. Any week stays editable forever, and everything derived from a
 * week is computed live - `liveFootersForAgent` below is the single source
 * of the footer (জের / DUE / হপ্তা) for the agent page, the agent report and
 * settlement.
 *
 * Sheet rows move REAL warehouse stock (client decision 2026-12-18):
 *   - a `given` movement posts an atomic `to_agent` outflow in the SAME
 *     transaction, so the sheet can never disagree with the balance;
 *   - editing/deleting one posts a compensating `correction` movement and
 *     stamps `correctedAt` (stock_movements is append-only);
 *   - daily entries post the finished biri they produce (`biri_received`),
 *     delta-adjusted on every save - they never touch raw material, which
 *     already left the warehouse when it was given to the agent.
 *
 * Derived footer inputs (never stored twice):
 *   opening = previous week's জের + any manual opening rows (per material)
 *   given   = Σ record_movements(kind=given | received)  (received = legacy rows)
 *   prevDue = previous week's live DUE (0 for the agent's first week)
 *
 * There is no book any more: scope is the page's permission gate, not row
 * ownership (the book-based visibility rules went with the books).
 */

export class RecordError extends Error {
  constructor(
    public code:
      | "not_found"
      | "exists"
      | "bad_date"
      | "bad_qty"
      | "forbidden"
      | "entry_exists",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RecordError";
  }
}

type Ctx = { userId: string };

async function loadRecord(recordId: string) {
  const record = await prisma.weeklyRecord.findUnique({ where: { id: recordId } });
  if (!record) throw new RecordError("not_found");
  return record;
}

// ---------------------------------------------------------------------------
// Weeks & listing
// ---------------------------------------------------------------------------

export type WeekCell = {
  weekStart: string; // YYYY-MM-DD
  weekEnd: string;
  recordId: string | null;
  recordCode: string | null;
  /** True when the week's sheet carries at least one day row. */
  hasEntries: boolean;
  agentName: string | null;
};

/** Weeks around `anchor` (default: today), one row per week for a scope. */
async function weekCells(
  scope: Prisma.WeeklyRecordWhereInput,
  anchor?: Date,
): Promise<WeekCell[]> {
  const settings = await prisma.appSetting.findUnique({ where: { id: "singleton" } });
  const startDay = settings?.weekStartDay ?? 1;
  const today = anchor ?? new Date();

  const cells: WeekCell[] = [];
  // 5 weeks back, the current week, and 2 ahead (next week's record is
  // usually created right after closing the current one).
  const thisWeek = weekBounds(today, startDay);
  for (let i = 5; i >= -2; i--) {
    const start = new Date(thisWeek.start.getTime() - i * 7 * 86_400_000);
    const end = new Date(start.getTime() + 6 * 86_400_000);
    cells.push({
      weekStart: start.toISOString().slice(0, 10),
      weekEnd: end.toISOString().slice(0, 10),
      recordId: null,
      recordCode: null,
      hasEntries: false,
      agentName: null,
    });
  }

  const records = await prisma.weeklyRecord.findMany({
    where: {
      ...scope,
      weekStart: { gte: new Date(cells[0].weekStart), lte: new Date(cells[cells.length - 1].weekStart) },
    },
    include: { agent: { select: { name: true } }, dailyEntries: { select: { id: true } } },
    orderBy: { weekStart: "asc" },
  });

  // One record per (agent, week); the cell shows the first (by code).
  const byWeek = new Map<string, (typeof records)[number]>();
  for (const r of records) {
    const key = r.weekStart.toISOString().slice(0, 10);
    if (!byWeek.has(key)) byWeek.set(key, r);
  }
  for (const cell of cells) {
    const r = byWeek.get(cell.weekStart);
    if (r) {
      cell.recordId = r.id;
      cell.recordCode = r.recordCode;
      cell.hasEntries = r.dailyEntries.length > 0;
      cell.agentName = r.agent.name;
    }
  }
  return cells;
}

/**
 * Weeks around `anchor` for ONE agent (the agent page's strip). Works with
 * zero records - the cells come from the calendar, not from rows - so a brand
 * new agent already shows its week strip.
 */
export async function listWeeksForAgent(agentId: string, anchor?: Date): Promise<WeekCell[]> {
  return weekCells({ agentId }, anchor);
}


// ---------------------------------------------------------------------------
// Create (Sl. No. sequence)
// ---------------------------------------------------------------------------

/**
 * Create the record and audit it. Nothing derived is written here: the
 * week's opening জের and DUE come from the live chain at read time
 * (`liveFootersForAgent`), so a week opened out of order - or an earlier
 * week corrected later - simply recomputes on the next read.
 */
async function createRecordCore(
  input: {
    agentId: string;
    weekStart: Date;
    recordCode: string;
  },
  userId: string,
) {
  const weekEnd = new Date(input.weekStart.getTime() + 6 * 86_400_000);

  const record = await prisma.weeklyRecord.create({
    data: {
      recordCode: input.recordCode,
      agentId: input.agentId,
      weekStart: input.weekStart,
      weekEnd,
    },
  });

  await recordAudit({
    accountId: userId,
    action: "weekly_record_created",
    entity: "weekly_record",
    entityId: record.id,
    after: {
      recordCode: input.recordCode,
      agentId: input.agentId,
      weekStart: input.weekStart.toISOString().slice(0, 10),
    },
  });
  return record;
}

/** The configured week start day (Monday unless an admin changed it). */
async function weekStartDay(): Promise<number> {
  return (await prisma.appSetting.findUnique({ where: { id: "singleton" } }))?.weekStartDay ?? 1;
}

/**
 * The record for (agent, week): found when it exists, created with that
 * week's next Sl. No. when it doesn't. Both entry paths share it - the
 * explicit "open week" flow below and `recordForDate`'s automatic resolution.
 */
async function findOrCreateWeekRecord(
  agentId: string,
  weekStart: Date,
  ctx: { userId: string },
) {
  const existing = await prisma.weeklyRecord.findFirst({ where: { agentId, weekStart } });
  if (existing) return existing;
  const sameWeekCount = await prisma.weeklyRecord.count({ where: { weekStart } });
  return createRecordCore(
    { agentId, weekStart, recordCode: recordCodeFor(sameWeekCount) },
    ctx.userId,
  );
}


/**
 * Open a week for an agent EXPLICITLY - no book involved (books are
 * deleted in the next stage). জেर carry-forward is gone: opening balances and DUE are read live from the
 * previous week at render time, never written. The Sl. No. is the sequence
 * within the week.
 */
export async function openWeekForAgent(
  input: { agentId: string; weekStartIso: string },
  ctx: { userId: string },
) {
  const weekStart = new Date(input.weekStartIso);
  if (Number.isNaN(weekStart.getTime())) throw new RecordError("bad_date");

  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, deletedAt: null },
    select: { id: true },
  });
  if (!agent) throw new RecordError("not_found");

  // The unique key on (agentId, weekStart) is the constraint; this check
  // turns a race into a friendly `exists` instead of a database error.
  const duplicate = await prisma.weeklyRecord.findFirst({
    where: { agentId: input.agentId, weekStart },
    select: { id: true },
  });
  if (duplicate) throw new RecordError("exists");

  const bounds = weekBounds(weekStart, await weekStartDay());
  return findOrCreateWeekRecord(input.agentId, bounds.start, ctx);
}

/**
 * The week record a DATE belongs to, opened on first use (client request
 * 2026-12-21: the agent page has no week strip and no "open week" step -
 * every form posts ONE day, and saving resolves that day's week here).
 *
 * Same (agentId, weekStart) uniqueness and the same Sl. No. sequence as the
 * explicit flow, so a week reached through either path is the same record.
 */
export async function recordForDate(
  input: { agentId: string; dateIso: string },
  ctx: { userId: string },
) {
  const date = new Date(input.dateIso);
  if (Number.isNaN(date.getTime())) throw new RecordError("bad_date");

  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, deletedAt: null },
    select: { id: true },
  });
  if (!agent) throw new RecordError("not_found");

  const { start } = weekBounds(date, await weekStartDay());
  return findOrCreateWeekRecord(input.agentId, start, ctx);
}

// ---------------------------------------------------------------------------
// Writes (weeks never freeze: any week is editable at any time)
// ---------------------------------------------------------------------------

type DailyStockTarget = { warehouseId: string; biriItemId: string };

/**
 * Save the week's day rows. When a stock target is given, each day posts the
 * FINISHED BIRI it produced - net and scrap as two separately tagged rows on
 * the same item - delta-adjusted against what that entry already posted, so a
 * re-save or a clear posts only the difference (a negative one becomes an
 * `adjustment`). Raw material is never touched here: it left the warehouse
 * when it was given to the agent.
 */
export async function saveDailyEntries(
  recordId: string,
  rows: { dateIso: string; net: number; scrap: number; note?: string | null }[],
  ctx: Ctx,
  stock?: DailyStockTarget,
) {
  const record = await loadRecord(recordId);

  const upserts: { date: Date; net: number; scrap: number; total: number; note: string | null }[] = [];
  const clears: Date[] = [];
  for (const row of rows) {
    const date = new Date(row.dateIso);
    if (Number.isNaN(date.getTime())) throw new RecordError("bad_date");
    if (date < record.weekStart || date > record.weekEnd) throw new RecordError("bad_date");
    if (!Number.isFinite(row.net) || !Number.isFinite(row.scrap) || row.net < 0 || row.scrap < 0) throw new RecordError("bad_qty");
    const note = row.note?.trim() || null;
    // 0/0 clears the row - but a day that carries only a note (Excel's
    // "Return from Pintu" days) must survive, so clearing needs no note.
    if (row.net === 0 && row.scrap === 0 && !note) {
      clears.push(date); // a cleared row deletes its entry
      continue;
    }
    const total = Math.round((row.net + row.scrap) * 1000) / 1000;
    upserts.push({ date, net: row.net, scrap: row.scrap, total, note });
  }
  if (upserts.length === 0 && clears.length === 0) throw new RecordError("bad_qty");

  const postedNet = await prisma.$transaction(async (tx) => {
    const touched: { id: string; net: number; scrap: number }[] = [];

    for (const e of upserts) {
      const row = await tx.registerDailyEntry.upsert({
        where: { weeklyRecordId_entryDate: { weeklyRecordId: record.id, entryDate: e.date } },
        update: { netQty: e.net, scrapQty: e.scrap, totalQty: e.total, note: e.note, enteredById: ctx.userId },
        create: {
          weeklyRecordId: record.id,
          entryDate: e.date,
          netQty: e.net,
          scrapQty: e.scrap,
          totalQty: e.total,
          note: e.note,
          enteredById: ctx.userId,
        },
      });
      touched.push({ id: row.id, net: e.net, scrap: e.scrap });
    }

    // Cleared days: reverse whatever their entry had posted, then drop it.
    for (const date of clears) {
      const existing = await tx.registerDailyEntry.findUnique({
        where: { weeklyRecordId_entryDate: { weeklyRecordId: record.id, entryDate: date } },
      });
      if (!existing) continue;
      await postEntryDelta(tx, existing.id, "net", 0, stock, ctx.userId);
      await postEntryDelta(tx, existing.id, "scrap", 0, stock, ctx.userId);
      await tx.registerDailyEntry.delete({ where: { id: existing.id } });
    }

    for (const t of touched) {
      await postEntryDelta(tx, t.id, "net", t.net, stock, ctx.userId);
      await postEntryDelta(tx, t.id, "scrap", t.scrap, stock, ctx.userId);
    }
    return touched.length;
  });

  await recordAudit({
    accountId: ctx.userId,
    action: "daily_entries_saved",
    entity: "weekly_record",
    entityId: record.id,
    after: { saved: upserts.length, cleared: clears.length, biriPosted: stock ? postedNet : 0 },
  });
}

/**
 * Save ONE day's entry for an agent - the single-day form (client request
 * 2026-12-21). Resolves the day's week through `recordForDate` (creating it
 * on first use), then upserts that one row via the unchanged week writer.
 *
 * `entryId` marks an EDIT. When the date changed, the row MOVES to the new
 * day's week rather than leaving a duplicate behind: its stock postings hang
 * off the entry id, so they travel untouched - a date correction never
 * re-posts or splits the finished biri. A different entry already sitting on
 * the destination day is refused (`entry_exists`) instead of overwritten.
 */
export async function saveDayEntry(
  input: {
    agentId: string;
    dateIso: string;
    net: number;
    scrap: number;
    note?: string | null;
    /** The row being edited; null/absent = a fresh day. */
    entryId?: string | null;
  },
  ctx: Ctx,
  stock?: DailyStockTarget,
) {
  // Validate BEFORE resolving the week, so a bad save never leaves an empty
  // week record behind. Quantities must be finite and non-negative, and a
  // 0/0-without-note row only means CLEARING a day that exists (the old
  // grid's behaviour) - with nothing to clear there is nothing to save.
  if (!Number.isFinite(input.net) || !Number.isFinite(input.scrap) || input.net < 0 || input.scrap < 0) {
    throw new RecordError("bad_qty");
  }
  if (input.net === 0 && input.scrap === 0 && !input.note?.trim()) {
    const date = new Date(input.dateIso);
    const existing = Number.isNaN(date.getTime())
      ? null
      : await prisma.registerDailyEntry.findFirst({
          where: { entryDate: date, weeklyRecord: { agentId: input.agentId } },
          select: { id: true },
        });
    if (!existing) throw new RecordError("bad_qty");
  }

  const record = await recordForDate({ agentId: input.agentId, dateIso: input.dateIso }, ctx);

  if (input.entryId) {
    const existing = await prisma.registerDailyEntry.findUnique({
      where: { id: input.entryId },
      include: { weeklyRecord: { select: { agentId: true } } },
    });
    // A stale or foreign link must never hijack another agent's row.
    if (!existing || existing.weeklyRecord.agentId !== input.agentId) {
      throw new RecordError("not_found");
    }
    const nextDate = new Date(input.dateIso);
    const moves =
      nextDate.getTime() !== existing.entryDate.getTime() ||
      existing.weeklyRecordId !== record.id;
    if (moves) {
      const clash = await prisma.registerDailyEntry.findFirst({
        where: { weeklyRecordId: record.id, entryDate: nextDate, id: { not: input.entryId } },
        select: { id: true },
      });
      if (clash) throw new RecordError("entry_exists");
      await prisma.registerDailyEntry.update({
        where: { id: input.entryId },
        data: { entryDate: nextDate, weeklyRecordId: record.id },
      });
    }
  }

  await saveDailyEntries(
    record.id,
    [{ dateIso: input.dateIso, net: input.net, scrap: input.scrap, note: input.note }],
    ctx,
    stock,
  );
  return record;
}

/**
 * What one entry's finished-biri postings summed to, per category (0 when it
 * never posted). Category-tagged refTypes keep net and scrap separable in
 * stock without a schema change, so packaging can treat them differently.
 */
async function postedFor(
  tx: Prisma.TransactionClient,
  entryId: string,
  cat: "net" | "scrap",
): Promise<number> {
  const rows = await tx.stockMovement.findMany({
    where: { refType: `daily_entry:${cat}`, refId: entryId },
    select: { quantity: true },
  });
  return rows.reduce((a, r) => a + Number(r.quantity), 0);
}

/**
 * Post `desired - alreadyPosted` for one category: positive deltas land as
 * `biri_received` (visible in Stock -> Agent Biri), negative ones as a signed
 * `adjustment` with note "correction". `stock` undefined = sheet-only saving,
 * which posts nothing. Shared by the save path and `deleteRecordEntry`, whose
 * delete posts `desired = 0` to unwind everything the entry put in.
 */
async function postEntryDelta(
  tx: Prisma.TransactionClient,
  entryId: string,
  cat: "net" | "scrap",
  desired: number,
  stock: DailyStockTarget | null | undefined,
  userId: string,
) {
  if (!stock) return;
  const already = await postedFor(tx, entryId, cat);
  const delta = Math.round((desired - already) * 1000) / 1000;
  if (delta === 0) return;
  const prepared = await prepareMovement({
    // Positive deltas are real inflows; reductions are signed adjustments
    // (a negative "in" movement is not a thing, an adjustment is).
    kind: delta > 0 ? "biri_received" : "adjustment",
    stockItemId: stock.biriItemId,
    warehouseId: stock.warehouseId,
    lines: [{ uomId: await uomOf(stock.biriItemId), qty: delta }],
    note: delta > 0 ? `biri ${cat}` : `correction: biri ${cat}`,
    enteredById: userId,
    refType: `daily_entry:${cat}`,
    refId: entryId,
  });
  await applyMovement(tx, prepared);
}

/**
 * The warehouse + finished-biri item an entry's stock postings landed on:
 * what the edit form preselects, so a correction posts its delta to the SAME
 * place instead of splitting the entry across two targets. Null for entries
 * that never posted (saved before a finished-biri item existed).
 */
export async function entryStockTarget(entryId: string): Promise<DailyStockTarget | null> {
  const row = await prisma.stockMovement.findFirst({
    where: { refType: { in: ["daily_entry:net", "daily_entry:scrap"] }, refId: entryId },
    select: { warehouseId: true, stockItemId: true },
  });
  return row ? { warehouseId: row.warehouseId, biriItemId: row.stockItemId } : null;
}

/**
 * Delete ONE day's entry (the history row's Delete button): everything it
 * posted to finished-biri stock is reversed first - net and scrap back to
 * zero - then the row goes, all in one transaction. The stock target comes
 * from the entry's OWN postings, so a delete always unwinds exactly what that
 * entry put in, whatever pickers the form happens to show.
 */
export async function deleteRecordEntry(entryId: string, ctx: Ctx) {
  const entry = await prisma.registerDailyEntry.findUnique({ where: { id: entryId } });
  if (!entry) throw new RecordError("not_found");

  const target = await entryStockTarget(entryId);
  await prisma.$transaction(async (tx) => {
    await postEntryDelta(tx, entryId, "net", 0, target, ctx.userId);
    await postEntryDelta(tx, entryId, "scrap", 0, target, ctx.userId);
    await tx.registerDailyEntry.delete({ where: { id: entryId } });
  });

  await recordAudit({
    accountId: ctx.userId,
    action: "daily_entry_deleted",
    entity: "weekly_record",
    entityId: entry.weeklyRecordId,
    after: {
      entryId,
      date: entry.entryDate.toISOString().slice(0, 10),
      net: Number(entry.netQty),
      scrap: Number(entry.scrapQty),
    },
  });
  return entryId;
}

async function uomOf(stockItemId: string): Promise<string> {
  const item = await prisma.stockItem.findUnique({
    where: { id: stockItemId },
    select: { uomId: true },
  });
  if (!item) throw new StockError("item_inactive");
  return item.uomId;
}

/** First active warehouse - the default when a form doesn't pick one. */
async function defaultWarehouseId(): Promise<string> {
  const wh = await prisma.warehouse.findFirst({
    where: { isActive: true },
    orderBy: { code: "asc" },
    select: { id: true },
  });
  if (!wh) throw new StockError("warehouse_missing");
  return wh.id;
}

/**
 * Give material to the agent: ONE transaction posts the sheet row and the
 * atomic `to_agent` outflow together. Only `given` is enterable by hand -
 * opening arrives via carry-forward and return/receive are gone for now.
 */
export async function addRecordMovement(
  recordId: string,
  input: {
    kind: string;
    stockItemId: string;
    qty: number;
    note?: string | null;
    warehouseId?: string | null;
    /** Day the hand-over happened (YYYY-MM-DD); defaults to now. */
    occurredAtIso?: string;
  },
  ctx: Ctx,
) {
  const record = await loadRecord(recordId);
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new RecordError("bad_qty");
  if (input.kind !== "given") throw new RecordError("bad_qty");
  const occurredAt = input.occurredAtIso ? new Date(input.occurredAtIso) : new Date();
  if (Number.isNaN(occurredAt.getTime())) throw new RecordError("bad_date");

  const movement = await prisma.$transaction(async (tx) => {
    // Row first so the stock movement can carry refId at INSERT time
    // (StockMovement is append-only - no post-insert UPDATE allowed).
    const row = await tx.recordMovement.create({
      data: {
        weeklyRecordId: record.id,
        kind: "given",
        stockItemId: input.stockItemId,
        quantity: input.qty,
        occurredAt,
        note: input.note ?? null,
      },
    });
    const warehouseId = input.warehouseId ?? (await defaultWarehouseId());
    const prepared = await prepareMovement({
      kind: "to_agent",
      stockItemId: input.stockItemId,
      warehouseId,
      lines: [{ uomId: await uomOf(input.stockItemId), qty: input.qty }],
      note: input.note ?? null,
      enteredById: ctx.userId,
      refType: "record_movement",
      refId: row.id,
    });
    await applyMovement(tx, prepared);
    return row;
  });

  await recordAudit({
    accountId: ctx.userId,
    action: "record_movement_added",
    entity: "weekly_record",
    entityId: record.id,
    after: { kind: "given", stockItemId: input.stockItemId, qty: input.qty },
  });
  return movement;
}

/**
 * The stock movements a sheet row posted: its original outflow plus any
 * corrections (both refTypes point at the same row id). Empty for legacy
 * rows created before stock-posting existed.
 */
async function movementsOfRow(movementId: string) {
  return prisma.stockMovement.findMany({
    where: {
      refType: { in: ["record_movement", "record_movement_correction"] },
      refId: movementId,
    },
    select: { id: true, kind: true, quantity: true, warehouseId: true },
  });
}

/**
 * Edit a saved movement row: the qty delta is posted as a compensating
 * movement (extra `to_agent` when raised, `from_agent` when lowered) and the
 * row is stamped `correctedAt`. Rows from before stock-posting existed have
 * no linked movement, so they are corrected sheet-side only.
 */
export async function updateRecordMovement(
  movementId: string,
  input: { qty: number; note?: string | null },
  ctx: Ctx,
) {
  const row = await prisma.recordMovement.findUnique({
    where: { id: movementId },
  });
  if (!row) throw new RecordError("not_found");
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new RecordError("bad_qty");

  const oldQty = Number(row.quantity);
  const delta = Math.round((input.qty - oldQty) * 1000) / 1000;
  const posted = await movementsOfRow(movementId);
  // Legacy rows never posted stock: correct the sheet without touching balances.
  const origin = posted.find((m) => m.kind === "to_agent");

  await prisma.$transaction(async (tx) => {
    if (origin && delta !== 0) {
      const prepared = await prepareMovement({
        kind: delta > 0 ? "to_agent" : "from_agent",
        stockItemId: row.stockItemId,
        warehouseId: origin.warehouseId,
        lines: [{ uomId: await uomOf(row.stockItemId), qty: Math.abs(delta) }],
        note: "correction",
        enteredById: ctx.userId,
        refType: "record_movement_correction",
        refId: movementId,
      });
      await applyMovement(tx, prepared);
    }
    await tx.recordMovement.update({
      where: { id: movementId },
      data: { quantity: input.qty, note: input.note ?? row.note, correctedAt: new Date() },
    });
  });

  await recordAudit({
    accountId: ctx.userId,
    action: "record_movement_corrected",
    entity: "weekly_record",
    entityId: row.weeklyRecordId,
    after: { movementId, from: oldQty, to: input.qty, stockDelta: origin ? delta : 0 },
  });
  return movementId;
}

/**
 * Delete a movement row: everything it posted is reversed in one transaction
 * (legacy rows post nothing, so they simply disappear).
 */
export async function deleteRecordMovement(movementId: string, ctx: Ctx) {
  const row = await prisma.recordMovement.findUnique({
    where: { id: movementId },
  });
  if (!row) throw new RecordError("not_found");

  const posted = await movementsOfRow(movementId);
  const origin = posted.find((m) => m.kind === "to_agent");
  // Net stock this row moved out (origin minus any prior compensations).
  const netOut = posted.reduce(
    (a, m) => a + (m.kind === "to_agent" ? Number(m.quantity) : -Number(m.quantity)),
    0,
  );

  await prisma.$transaction(async (tx) => {
    if (origin && netOut > 0) {
      const prepared = await prepareMovement({
        kind: "from_agent",
        stockItemId: row.stockItemId,
        warehouseId: origin.warehouseId,
        lines: [{ uomId: await uomOf(row.stockItemId), qty: netOut }],
        note: "correction",
        enteredById: ctx.userId,
        refType: "record_movement_correction",
        refId: movementId,
      });
      await applyMovement(tx, prepared);
    }
    await tx.recordMovement.delete({ where: { id: movementId } });
  });

  await recordAudit({
    accountId: ctx.userId,
    action: "record_movement_deleted",
    entity: "weekly_record",
    entityId: row.weeklyRecordId,
    after: { movementId, stockItemId: row.stockItemId, qty: Number(row.quantity) },
  });
  return movementId;
}

/** Every hand-recorded payment kind (the form's select and both writers). */
const PAYMENT_KINDS = ["pre_adv", "advance", "payment", "a_c_pay"] as const;
type PaymentKind = (typeof PAYMENT_KINDS)[number];

function parsePaidOn(iso: string | undefined, fallback: Date): Date {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new RecordError("bad_date");
  return date;
}

export async function addRecordPayment(
  recordId: string,
  input: { kind: string; amount: number; paidOnIso?: string; note?: string | null },
  ctx: Ctx,
) {
  const record = await loadRecord(recordId);
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new RecordError("bad_qty");
  const kind = input.kind as PaymentKind;
  if (!(PAYMENT_KINDS as readonly string[]).includes(kind)) throw new RecordError("bad_qty");

  const payment = await prisma.recordPayment.create({
    data: {
      weeklyRecordId: record.id,
      kind,
      amount: input.amount,
      paidOn: parsePaidOn(input.paidOnIso, new Date()),
      note: input.note ?? null,
      recordedById: ctx.userId,
    },
  });
  await recordAudit({
    accountId: ctx.userId,
    action: "record_payment_added",
    entity: "weekly_record",
    entityId: record.id,
    after: { kind, amount: input.amount },
  });
  return payment;
}

/**
 * Edit a saved payment (the history row's Edit -> top form). Payments never
 * touch stock, so this is a plain update - EXCEPT a corrected date: a
 * payment belongs to the week its day falls in, so when `paidOn` moves into
 * another week the row FOLLOWS its day (re-resolving that week's record,
 * creating it if needed). That keeps both weeks' footers and the report's day
 * rows honest without a second write path.
 */
export async function updateRecordPayment(
  paymentId: string,
  input: { kind: string; amount: number; paidOnIso?: string | null; note?: string | null },
  ctx: Ctx,
) {
  const row = await prisma.recordPayment.findUnique({
    where: { id: paymentId },
    include: { weeklyRecord: { select: { agentId: true } } },
  });
  if (!row) throw new RecordError("not_found");
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new RecordError("bad_qty");
  const kind = input.kind as PaymentKind;
  if (!(PAYMENT_KINDS as readonly string[]).includes(kind)) throw new RecordError("bad_qty");

  let paidOn = row.paidOn;
  let weeklyRecordId = row.weeklyRecordId;
  if (input.paidOnIso) {
    const next = parsePaidOn(input.paidOnIso, row.paidOn);
    if (next.getTime() !== row.paidOn.getTime()) {
      const record = await recordForDate(
        { agentId: row.weeklyRecord.agentId, dateIso: input.paidOnIso },
        ctx,
      );
      paidOn = next;
      weeklyRecordId = record.id;
    }
  }

  const payment = await prisma.recordPayment.update({
    where: { id: paymentId },
    data: { kind, amount: input.amount, paidOn, note: input.note ?? null, weeklyRecordId },
  });
  await recordAudit({
    accountId: ctx.userId,
    action: "record_payment_updated",
    entity: "weekly_record",
    entityId: weeklyRecordId,
    after: {
      paymentId,
      kind,
      amount: input.amount,
      moved: weeklyRecordId !== row.weeklyRecordId,
    },
  });
  return payment;
}

/** Delete a saved payment: money rows carry no stock, so it simply goes. */
export async function deleteRecordPayment(paymentId: string, ctx: Ctx) {
  const row = await prisma.recordPayment.findUnique({ where: { id: paymentId } });
  if (!row) throw new RecordError("not_found");

  await prisma.recordPayment.delete({ where: { id: paymentId } });
  await recordAudit({
    accountId: ctx.userId,
    action: "record_payment_deleted",
    entity: "weekly_record",
    entityId: row.weeklyRecordId,
    after: { paymentId, kind: row.kind, amount: Number(row.amount) },
  });
  return paymentId;
}

/**
 * Material rows for the footer: agent list, falling back to rate-carrying
 * raws. Exported because the agent-report columns must list exactly the same
 * materials (in the same order) as the register footer.
 */
export async function footerMaterials(agentId: string): Promise<
  {
    stockItemId: string;
    code: string;
    nameBn: string;
    nameEn: string;
    uomCode: string;
    rate: number;
  }[]
> {
  const assigned = await prisma.agentMaterial.findMany({
    where: { agentId, isActive: true },
    include: {
      stockItem: {
        select: {
          id: true,
          code: true,
          nameBn: true,
          nameEn: true,
          consumptionPerPic: true,
          isActive: true,
          uom: { select: { code: true } },
        },
      },
    },
  });
  const fromAgent = assigned
    .filter((a) => a.stockItem.isActive)
    .map((a) => ({
      stockItemId: a.stockItem.id,
      code: a.stockItem.code,
      nameBn: a.stockItem.nameBn,
      nameEn: a.stockItem.nameEn,
      uomCode: a.stockItem.uom.code,
      rate: Number(a.stockItem.consumptionPerPic ?? 0),
    }));
  if (fromAgent.length > 0) return fromAgent;

  // Fallback before per-agent lists are configured: every active raw with a rate.
  const raws = await prisma.stockItem.findMany({
    where: { deletedAt: null, isActive: true, kind: "raw", consumptionPerPic: { not: null } },
    select: {
      id: true,
      code: true,
      nameBn: true,
      nameEn: true,
      consumptionPerPic: true,
      uom: { select: { code: true } },
    },
    orderBy: { code: "asc" },
  });
  return raws.map((r) => ({
    stockItemId: r.id,
    code: r.code,
    nameBn: r.nameBn,
    nameEn: r.nameEn,
    uomCode: r.uom.code,
    rate: Number(r.consumptionPerPic ?? 0),
  }));
}

// ---------------------------------------------------------------------------
// The live footer chain - the single source of every derived number
// ---------------------------------------------------------------------------

export type AgentFooterRow = {
  id: string;
  weekStart: Date;
  weekEnd: Date;
  recordCode: string;
  /** This week's footer, computed from the previous week's CURRENT data. */
  footer: FooterResult;
  /** The previous existing week's footer - null for the agent's first week. */
  prev: FooterResult | null;
};

export type AgentFooterChain = {
  agent: { id: string; payPerBiri: number };
  /** Column list, in footer/report order. */
  materials: Awaited<ReturnType<typeof footerMaterials>>;
  /** Every record of the agent, oldest first, footer threaded through. */
  rows: AgentFooterRow[];
};

/**
 * ALL of an agent's footers in one pass (client decision 2026-12-19: weeks
 * never freeze, so nothing is snapshotted - every read recomputes):
 *
 *   week N's opening = week N-1's balance per material + any manual opening rows
 *   week N's prevDue  = week N-1's live DUE
 *
 * walked oldest -> newest over ONE query of the agent's whole history.
 * Editing an earlier week therefore changes every later week's numbers on
 * the next read - the agent page, the agent report and settlement all
 * consume THIS shape, so they can never disagree with each other.
 */
export async function liveFootersForAgent(agentId: string): Promise<AgentFooterChain> {
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, deletedAt: null },
    select: { id: true, payPerBiri: true },
  });
  if (!agent) throw new RecordError("not_found");

  const [materials, records] = await Promise.all([
    footerMaterials(agentId),
    prisma.weeklyRecord.findMany({
      where: { agentId },
      orderBy: { weekStart: "asc" },
      include: {
        dailyEntries: { select: { netQty: true, scrapQty: true } },
        movements: { select: { stockItemId: true, kind: true, quantity: true } },
        payments: { select: { amount: true } },
      },
    }),
  ]);

  const rows: AgentFooterRow[] = [];
  let prev: FooterResult | null = null;
  for (const r of records) {
    const materialInputs: MaterialInput[] = materials.map((m) => {
      // Opening = the previous week's balance for this material, plus any
      // manual opening rows (none are enterable yet; first weeks start at 0).
      const manual = r.movements
        .filter((mv) => mv.kind === "opening" && mv.stockItemId === m.stockItemId)
        .reduce((a, mv) => a + Number(mv.quantity), 0);
      const carried = prev
        ? Number(prev.materials.find((f) => f.stockItemId === m.stockItemId)?.balance ?? 0)
        : 0;
      // given = what the agent was handed (legacy `received` rows count too).
      const received = r.movements
        .filter(
          (mv) =>
            (mv.kind === "given" || mv.kind === "received") && mv.stockItemId === m.stockItemId,
        )
        .reduce((a, mv) => a + Number(mv.quantity), 0);
      return { stockItemId: m.stockItemId, opening: carried + manual, received, rate: m.rate };
    });

    const footer = computeFooter({
      entries: r.dailyEntries.map((e) => ({ net: Number(e.netQty), scrap: Number(e.scrapQty) })),
      materials: materialInputs,
      payments: r.payments.map((p) => Number(p.amount)),
      prevDue: prev ? prev.due : 0,
      payPerBiri: Number(agent.payPerBiri),
    });

    rows.push({
      id: r.id,
      weekStart: r.weekStart,
      weekEnd: r.weekEnd,
      recordCode: r.recordCode,
      footer,
      prev,
    });
    prev = footer;
  }

  return { agent: { id: agent.id, payPerBiri: Number(agent.payPerBiri) }, materials, rows };
}

/**
 * Chains for a whole LIST page at once (agents index): one chain per agent,
 * run in parallel. Agents that vanished mid-flight are simply skipped.
 */
export async function liveFootersForAgents(
  agentIds: string[],
): Promise<Map<string, AgentFooterChain>> {
  const results = await Promise.all(
    agentIds.map(async (id) => {
      try {
        return [id, await liveFootersForAgent(id)] as const;
      } catch (e) {
        if (e instanceof RecordError) return null;
        throw e;
      }
    }),
  );
  return new Map(
    results.filter((r): r is readonly [string, AgentFooterChain] => r !== null),
  );
}

export type RecordRows = {
  record: Awaited<ReturnType<typeof loadRecord>>;
  entries: {
    id: string;
    entryDate: Date;
    net: number;
    scrap: number;
    total: number;
    note: string | null;
  }[];
  movements: {
    id: string;
    kind: string;
    quantity: number;
    occurredAt: Date;
    note: string | null;
    correctedAt: Date | null;
    stockItem: { code: string; nameEn: string };
  }[];
  payments: { id: string; kind: string; amount: number; paidOn: Date; note: string | null }[];
  materials: { stockItemId: string; code: string }[];
};

export type RecordDetail = RecordRows & {
  footer: ReturnType<typeof computeFooter>;
};

/**
 * The RAW rows of one week - exactly what the entry page shows (no derived
 * numbers on that page: the visuals live on /agent-report).
 */
export async function getRecordRows(recordId: string): Promise<RecordRows> {
  const record = await loadRecord(recordId);
  const [entries, movements, payments, materials] = await Promise.all([
    prisma.registerDailyEntry.findMany({
      where: { weeklyRecordId: record.id },
      orderBy: { entryDate: "asc" },
    }),
    prisma.recordMovement.findMany({
      where: { weeklyRecordId: record.id },
      orderBy: { occurredAt: "asc" },
      include: { stockItem: { select: { code: true, nameEn: true } } },
    }),
    prisma.recordPayment.findMany({
      where: { weeklyRecordId: record.id },
      orderBy: { paidOn: "asc" },
    }),
    footerMaterials(record.agentId),
  ]);

  return {
    record,
    entries: entries.map((e) => ({
      id: e.id,
      entryDate: e.entryDate,
      net: Number(e.netQty),
      scrap: Number(e.scrapQty),
      total: Number(e.totalQty),
      note: e.note,
    })),
    movements: movements.map((mv) => ({
      id: mv.id,
      kind: mv.kind,
      quantity: Number(mv.quantity),
      occurredAt: mv.occurredAt,
      note: mv.note,
      correctedAt: mv.correctedAt,
      stockItem: mv.stockItem,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      amount: Number(p.amount),
      paidOn: p.paidOn,
      note: p.note,
    })),
    materials: materials.map((m) => ({ stockItemId: m.stockItemId, code: m.code })),
  };
}

/** Rows + the live footer (recomputed from the chain on every read). */
export async function getRecordDetail(recordId: string): Promise<RecordDetail> {
  const rows = await getRecordRows(recordId);
  const chain = await liveFootersForAgent(rows.record.agentId);
  const row = chain.rows.find((r) => r.id === rows.record.id);
  if (!row) throw new RecordError("not_found");
  return { ...rows, footer: row.footer };
}
