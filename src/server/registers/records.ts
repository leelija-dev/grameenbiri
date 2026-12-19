import type { Prisma } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement, StockError } from "@/server/stock/movements";
import { computeFooter, recordCodeFor, weekBounds, type MaterialInput } from "./formulas";

/**
 * The agent's weekly sheet data (PLAN §5.3 / M4) - the spreadsheet's heart,
 * now reached from the agent page instead of a register book.
 *
 * Lifecycle: draft (editable) -> save final (locked) -> close (immutable
 * snapshot + carry-forward). Reopen (admin) appends a NEW closing on the
 * next close - snapshots are never edited (DB triggers enforce it).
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
 *   opening = Σ record_movements(kind=opening) per material
 *   given   = Σ record_movements(kind=given | received)  (received = legacy rows)
 *   prevDue = latest closing of any earlier record of THIS agent
 *
 * There is no book any more: scope is the page's permission gate, not row
 * ownership (the book-based visibility rules went with the books).
 */

export class RecordError extends Error {
  constructor(
    public code:
      | "not_found"
      | "exists"
      | "final"
      | "closed"
      | "not_final"
      | "no_entries"
      | "bad_date"
      | "bad_qty"
      | "forbidden",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RecordError";
  }
}

type Ctx = { userId: string };

async function loadRecordForWrite(recordId: string) {
  const record = await prisma.weeklyRecord.findUnique({ where: { id: recordId } });
  if (!record) throw new RecordError("not_found");
  return record;
}

async function loadRecordForRead(recordId: string) {
  const record = await prisma.weeklyRecord.findUnique({ where: { id: recordId } });
  if (!record) throw new RecordError("not_found");
  return record;
}

function assertDraft(record: { isFinal: boolean; status: string }) {
  if (record.isFinal) throw new RecordError("final");
  if (record.status !== "open") throw new RecordError("closed");
}

// ---------------------------------------------------------------------------
// Weeks & listing
// ---------------------------------------------------------------------------

export type WeekCell = {
  weekStart: string; // YYYY-MM-DD
  weekEnd: string;
  recordId: string | null;
  recordCode: string | null;
  status: string | null;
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
      status: null,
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
      cell.status = r.status;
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
// Create (Sl. No. sequence + opening carry-forward)
// ---------------------------------------------------------------------------

type CoreRecordInput = {
  agentId: string;
  weekStart: Date;
  recordCode: string;
  /** Previous record of the SAME agent - its latest closing is the জের source. */
  prevRecordId: string | null;
};

/**
 * Create the record + materialise the carry-forward in one transaction, and
 * audit it. The whole opening semantics of the week live here, in one place.
 */
async function createRecordCore(input: CoreRecordInput, userId: string) {
  const prevClosing = input.prevRecordId
    ? await prisma.weeklyClosing.findFirst({
        where: { weeklyRecordId: input.prevRecordId },
        orderBy: { computedAt: "desc" },
      })
    : null;
  const carry = prevClosing !== null;
  const snapshot = (prevClosing?.snapshot ?? null) as {
    materials?: { stockItemId: string; balance: number }[];
  } | null;

  const weekEnd = new Date(input.weekStart.getTime() + 6 * 86_400_000);

  const record = await prisma.$transaction(async (tx) => {
    const created = await tx.weeklyRecord.create({
      data: {
        recordCode: input.recordCode,
        agentId: input.agentId,
        weekStart: input.weekStart,
        weekEnd,
        openingSource: carry ? "carry" : "manual",
      },
    });

    // Carry-forward: materialize last week's জের as opening movements.
    if (carry && snapshot?.materials) {
      const rows = snapshot.materials
        .filter((m) => Number(m.balance) !== 0)
        .map((m) => ({
          weeklyRecordId: created.id,
          kind: "opening" as const,
          stockItemId: m.stockItemId,
          quantity: m.balance,
          occurredAt: input.weekStart,
          note: "carry-forward",
        }));
      if (rows.length > 0) await tx.recordMovement.createMany({ data: rows });
    }
    return created;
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
      openingSource: carry ? "carry" : "manual",
    },
  });
  return record;
}


/**
 * Open a week for an agent FROM THE AGENT PAGE - no book involved (books are
 * deleted in the next stage). Same lifecycle and same জেर carry-forward as
 * `createRecord`; the Sl. No. is the sequence within the week.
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

  const weekStartDay = (await prisma.appSetting.findUnique({ where: { id: "singleton" } }))
    ?.weekStartDay ?? 1;
  const bounds = weekBounds(weekStart, weekStartDay);

  const sameWeekCount = await prisma.weeklyRecord.count({
    where: { weekStart: bounds.start },
  });
  const recordCode = recordCodeFor(sameWeekCount);

  const prevRecord = await prisma.weeklyRecord.findFirst({
    where: { agentId: input.agentId, weekStart: { lt: bounds.start } },
    orderBy: { weekStart: "desc" },
    select: { id: true },
  });

  return createRecordCore(
    {
      agentId: input.agentId,
      weekStart: bounds.start,
      recordCode,
      prevRecordId: prevRecord?.id ?? null,
    },
    ctx.userId,
  );
}

// ---------------------------------------------------------------------------
// Draft-phase writes (blocked once final / closed)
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
  const record = await loadRecordForWrite(recordId);
  assertDraft(record);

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
      clears.push(date); // draft-phase: a cleared row deletes its entry
      continue;
    }
    const total = Math.round((row.net + row.scrap) * 1000) / 1000;
    upserts.push({ date, net: row.net, scrap: row.scrap, total, note });
  }
  if (upserts.length === 0 && clears.length === 0) throw new RecordError("bad_qty");

  // Category-tagged refTypes: net and scrap stay separable in stock without
  // a schema change, so packaging can treat them as different categories.
  const postedFor = async (entryId: string, cat: "net" | "scrap"): Promise<number> => {
    const rows = await prisma.stockMovement.findMany({
      where: { refType: `daily_entry:${cat}`, refId: entryId },
      select: { quantity: true },
    });
    return rows.reduce((a, r) => a + Number(r.quantity), 0);
  };

  /**
   * Post `desired - alreadyPosted` for one category: positive deltas land as
   * `biri_received` (visible in Stock -> Agent Biri), negative ones as a
   * signed `adjustment` with note "correction".
   */
  const postDelta = async (
    tx: Prisma.TransactionClient,
    entryId: string,
    cat: "net" | "scrap",
    desired: number,
  ) => {
    if (!stock) return;
    const already = await postedFor(entryId, cat);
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
      enteredById: ctx.userId,
      refType: `daily_entry:${cat}`,
      refId: entryId,
    });
    await applyMovement(tx, prepared);
  };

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
      await postDelta(tx, existing.id, "net", 0);
      await postDelta(tx, existing.id, "scrap", 0);
      await tx.registerDailyEntry.delete({ where: { id: existing.id } });
    }

    for (const t of touched) {
      await postDelta(tx, t.id, "net", t.net);
      await postDelta(tx, t.id, "scrap", t.scrap);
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
  },
  ctx: Ctx,
) {
  const record = await loadRecordForWrite(recordId);
  assertDraft(record);
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new RecordError("bad_qty");
  if (input.kind !== "given") throw new RecordError("bad_qty");

  const movement = await prisma.$transaction(async (tx) => {
    // Row first so the stock movement can carry refId at INSERT time
    // (StockMovement is append-only - no post-insert UPDATE allowed).
    const row = await tx.recordMovement.create({
      data: {
        weeklyRecordId: record.id,
        kind: "given",
        stockItemId: input.stockItemId,
        quantity: input.qty,
        occurredAt: new Date(),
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
    include: { weeklyRecord: { select: { isFinal: true, status: true } } },
  });
  if (!row) throw new RecordError("not_found");
  assertDraft(row.weeklyRecord);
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
    include: { weeklyRecord: { select: { isFinal: true, status: true } } },
  });
  if (!row) throw new RecordError("not_found");
  assertDraft(row.weeklyRecord);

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

export async function addRecordPayment(
  recordId: string,
  input: { kind: string; amount: number; paidOnIso?: string; note?: string | null },
  ctx: Ctx,
) {
  const record = await loadRecordForWrite(recordId);
  assertDraft(record);
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new RecordError("bad_qty");
  const kind = input.kind as "pre_adv" | "advance" | "payment" | "a_c_pay";
  if (!["pre_adv", "advance", "payment", "a_c_pay"].includes(kind)) throw new RecordError("bad_qty");

  const payment = await prisma.recordPayment.create({
    data: {
      weeklyRecordId: record.id,
      kind,
      amount: input.amount,
      paidOn: input.paidOnIso ? new Date(input.paidOnIso) : new Date(),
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

// ---------------------------------------------------------------------------
// Final save -> close -> reopen
// ---------------------------------------------------------------------------

export async function saveRecordFinal(recordId: string, ctx: Ctx) {
  const record = await loadRecordForWrite(recordId);
  if (record.isFinal) throw new RecordError("final");
  if (record.status !== "open") throw new RecordError("closed");

  const entryCount = await prisma.registerDailyEntry.count({ where: { weeklyRecordId: record.id } });
  if (entryCount === 0) throw new RecordError("no_entries");

  const updated = await prisma.weeklyRecord.update({
    where: { id: record.id },
    data: { isFinal: true, finalAt: new Date(), finalById: ctx.userId },
  });
  await recordAudit({
    accountId: ctx.userId,
    action: "weekly_record_finalized",
    entity: "weekly_record",
    entityId: record.id,
    after: { entryCount },
  });
  return updated;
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

/** DUE carried into `record` from the previous record's closing snapshot. */
export async function prevDueFor(record: { agentId: string; weekStart: Date }): Promise<number> {
  const prevRecord = await prisma.weeklyRecord.findFirst({
    where: {
      agentId: record.agentId,
      weekStart: { lt: record.weekStart },
    },
    orderBy: { weekStart: "desc" },
    select: { id: true },
  });
  if (!prevRecord) return 0;
  const closing = await prisma.weeklyClosing.findFirst({
    where: { weeklyRecordId: prevRecord.id },
    orderBy: { computedAt: "desc" },
    select: { due: true },
  });
  return closing ? Number(closing.due) : 0;
}

export type RecordDetail = {
  record: Awaited<ReturnType<typeof loadRecordForRead>>;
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
  footer: ReturnType<typeof computeFooter>;
  canEdit: boolean;
};

/** Full sheet state + live footer (recomputed from DB on every read). */
export async function getRecordDetail(recordId: string): Promise<RecordDetail> {
  const record = await loadRecordForRead(recordId);
  const [entries, movements, payments, agent, prevDue] = await Promise.all([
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
    prisma.agent.findUniqueOrThrow({
      where: { id: record.agentId },
      select: { payPerBiri: true, name: true, code: true },
    }),
    prevDueFor(record),
  ]);

  const materialDefs = await footerMaterials(record.agentId);
  const materialInputs: MaterialInput[] = materialDefs.map((m) => {
    const opening = movements
      .filter((mv) => mv.kind === "opening" && mv.stockItemId === m.stockItemId)
      .reduce((a, mv) => a + Number(mv.quantity), 0);
    // provided = what the agent was GIVEN (kind=given; the legacy received
    // rows from before the rename count too, so old sheets keep their math).
    const received = movements
      .filter(
        (mv) =>
          (mv.kind === "given" || mv.kind === "received") && mv.stockItemId === m.stockItemId,
      )
      .reduce((a, mv) => a + Number(mv.quantity), 0);
    return { stockItemId: m.stockItemId, opening, received, rate: m.rate };
  });

  const footer = computeFooter({
    entries: entries.map((e) => ({ net: Number(e.netQty), scrap: Number(e.scrapQty) })),
    materials: materialInputs,
    payments: payments.map((p) => Number(p.amount)),
    prevDue,
    payPerBiri: Number(agent.payPerBiri),
  });

  const canEdit = !record.isFinal && record.status === "open";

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
    materials: materialDefs.map((m) => ({ stockItemId: m.stockItemId, code: m.code })),
    footer,
    canEdit,
  };
}

export async function closeRecord(recordId: string, ctx: Ctx) {
  const record = await loadRecordForWrite(recordId);
  if (record.status !== "open") throw new RecordError("closed");
  if (!record.isFinal) throw new RecordError("not_final");

  const detail = await getRecordDetail(recordId);

  const result = await prisma.$transaction(async (tx) => {
    // Materials footer rows are mutable bookkeeping (not snapshots).
    await tx.recordMaterial.deleteMany({ where: { weeklyRecordId: record.id } });
    await tx.recordMaterial.createMany({
      data: detail.footer.materials.map((m) => ({
        weeklyRecordId: record.id,
        stockItemId: m.stockItemId,
        provided: m.provided,
        expense: m.expense,
        balance: m.balance,
        rateUsed: m.rateUsed,
      })),
    });

    // Immutable snapshot: a NEW row every close (reopens append, never edit).
    const closing = await tx.weeklyClosing.create({
      data: {
        weeklyRecordId: record.id,
        netTotal: detail.footer.netTotal,
        scrapTotal: detail.footer.scrapTotal,
        scrapPct: detail.footer.scrapPct,
        haptaEarned: detail.footer.hapta,
        totalPay: detail.footer.totalPay,
        due: detail.footer.due,
        snapshot: JSON.parse(
          JSON.stringify({
            materials: detail.footer.materials,
            payments: detail.payments,
            prevDue: detail.footer.due - detail.footer.totalPay + detail.footer.hapta,
          }),
        ) as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    const updated = await tx.weeklyRecord.update({
      where: { id: record.id },
      data: { status: "closed", closedAt: new Date() },
    });
    return { closingId: closing.id, record: updated };
  });

  await recordAudit({
    accountId: ctx.userId,
    action: "weekly_record_closed",
    entity: "weekly_record",
    entityId: record.id,
    after: {
      netTotal: detail.footer.netTotal,
      scrapTotal: detail.footer.scrapTotal,
      hapta: detail.footer.hapta,
      totalPay: detail.footer.totalPay,
      due: detail.footer.due,
      closingId: result.closingId,
    },
  });
  return result.record;
}

export async function reopenRecord(recordId: string, ctx: Ctx) {
  // The gate is the action's `data.correct` permission (admin-only); there is
  // no book ownership to check any more.
  const record = await prisma.weeklyRecord.findUnique({ where: { id: recordId } });
  if (!record) throw new RecordError("not_found");
  if (record.status !== "closed") throw new RecordError("not_found");

  const updated = await prisma.weeklyRecord.update({
    where: { id: record.id },
    data: { status: "open", closedAt: null, isFinal: false, finalAt: null, finalById: null },
  });
  await recordAudit({
    accountId: ctx.userId,
    action: "weekly_record_reopened",
    entity: "weekly_record",
    entityId: record.id,
    before: { status: "closed", isFinal: true },
    after: { status: "open", isFinal: false },
  });
  return updated;
}
