import type { Prisma } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { canMutateBook, getBook } from "./books";
import { computeFooter, recordCodeFor, weekBounds, type MaterialInput } from "./formulas";

/**
 * Weekly register records (PLAN §5.3 / M4) - the spreadsheet's heart.
 *
 * Lifecycle: draft (editable) -> save final (locked) -> close (immutable
 * snapshot + carry-forward). Reopen (admin) appends a NEW closing on the
 * next close - snapshots are never edited (DB triggers enforce it).
 *
 * Derived footer inputs (never stored twice):
 *   opening = Σ record_movements(kind=opening) per material
 *   received = Σ record_movements(kind=received)
 *   prevDue = latest closing of any earlier record (book+agent)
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

type Ctx = { userId: string; canAssign: boolean };

async function loadRecordForWrite(recordId: string, ctx: Ctx) {
  const record = await prisma.weeklyRecord.findUnique({
    where: { id: recordId },
    include: { registerBook: true },
  });
  if (!record) throw new RecordError("not_found");
  // Records opened from the agent page carry no book (books are deleted in
  // the next stage); those are gated by the permission checks in the action
  // layer instead of by book ownership.
  if (record.registerBook && !canMutateBook(record.registerBook, ctx.userId, ctx.canAssign)) {
    throw new RecordError("forbidden");
  }
  return record;
}

async function loadRecordForRead(recordId: string, ctx: Ctx) {
  const record = await prisma.weeklyRecord.findUnique({
    where: { id: recordId },
    include: { registerBook: true },
  });
  if (!record) throw new RecordError("not_found");
  // Reads use the same visibility rule as the books list; bookless records
  // (opened from the agent page) are readable by anyone with page access.
  if (record.registerBook) {
    const visible =
      ctx.canAssign ||
      record.registerBook.staffAccountId === ctx.userId ||
      record.registerBook.staffAccountId === null;
    if (!visible) throw new RecordError("forbidden");
  }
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

/** Weeks around `anchor` for a book (the book page's strip). */
export async function listWeeks(bookId: string, ctx: Ctx, anchor?: Date): Promise<WeekCell[]> {
  await getBook(bookId, ctx.userId, ctx.canAssign);
  return weekCells({ registerBookId: bookId }, anchor);
}

/**
 * Weeks around `anchor` for ONE agent (the agent page's strip). Works with
 * zero records - the cells come from the calendar, not from rows - so a brand
 * new agent already shows its week strip.
 */
export async function listWeeksForAgent(agentId: string, anchor?: Date): Promise<WeekCell[]> {
  return weekCells({ agentId }, anchor);
}

export async function listRecordsForWeek(bookId: string, weekStartIso: string, ctx: Ctx) {
  await getBook(bookId, ctx.userId, ctx.canAssign);
  return prisma.weeklyRecord.findMany({
    where: { registerBookId: bookId, weekStart: new Date(weekStartIso) },
    include: {
      agent: { select: { id: true, name: true, code: true } },
      dailyEntries: { select: { id: true } },
      _count: { select: { dailyEntries: true, payments: true } },
    },
    orderBy: { recordCode: "asc" },
  });
}

// ---------------------------------------------------------------------------
// Create (Sl. No. sequence + opening carry-forward)
// ---------------------------------------------------------------------------

type CoreRecordInput = {
  registerBookId: string | null;
  agentId: string;
  weekStart: Date;
  recordCode: string;
  /** Previous record of the SAME agent - its latest closing is the জের source. */
  prevRecordId: string | null;
};

/**
 * Create the record + materialise the carry-forward in one transaction, and
 * audit it. Shared by the book flow and the agent page flow so the two can
 * never diverge on opening semantics.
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
        registerBookId: input.registerBookId,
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

export async function createRecord(
  input: { bookId: string; agentId: string; weekStartIso: string },
  ctx: Ctx,
) {
  const book = await getBook(input.bookId, ctx.userId, ctx.canAssign);
  if (!canMutateBook(book, ctx.userId, ctx.canAssign)) throw new RecordError("forbidden");

  const weekStart = new Date(input.weekStartIso);
  if (Number.isNaN(weekStart.getTime())) throw new RecordError("bad_date");

  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, deletedAt: null },
    select: { id: true },
  });
  if (!agent) throw new RecordError("not_found");

  const duplicate = await prisma.weeklyRecord.findUnique({
    where: {
      registerBookId_agentId_weekStart: {
        registerBookId: book.id,
        agentId: input.agentId,
        weekStart,
      },
    },
  });
  if (duplicate) throw new RecordError("exists");

  const weekStartDay = (await prisma.appSetting.findUnique({ where: { id: "singleton" } }))
    ?.weekStartDay ?? 1;
  const bounds = weekBounds(weekStart, weekStartDay);

  const sameWeekCount = await prisma.weeklyRecord.count({
    where: { registerBookId: book.id, weekStart: bounds.start },
  });
  const recordCode = recordCodeFor(sameWeekCount);

  const prevRecord = await prisma.weeklyRecord.findFirst({
    where: { registerBookId: book.id, agentId: input.agentId, weekStart: { lt: bounds.start } },
    orderBy: { weekStart: "desc" },
  });

  return createRecordCore(
    {
      registerBookId: book.id,
      agentId: input.agentId,
      weekStart: bounds.start,
      recordCode,
      prevRecordId: prevRecord?.id ?? null,
    },
    ctx.userId,
  );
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

  // Books still exist at this point, so the bookless unique key is not in the
  // schema yet - check by hand exactly where the constraint will live later.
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
      registerBookId: null,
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

export async function saveDailyEntries(
  recordId: string,
  rows: { dateIso: string; net: number; scrap: number; note?: string | null }[],
  ctx: Ctx,
) {
  const record = await loadRecordForWrite(recordId, ctx);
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

  for (const e of upserts) {
    await prisma.registerDailyEntry.upsert({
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
  }
  for (const date of clears) {
    await prisma.registerDailyEntry.deleteMany({ where: { weeklyRecordId: record.id, entryDate: date } });
  }

  await recordAudit({
    accountId: ctx.userId,
    action: "daily_entries_saved",
    entity: "weekly_record",
    entityId: record.id,
    after: { saved: upserts.length, cleared: clears.length },
  });
}

export async function addRecordMovement(
  recordId: string,
  input: { kind: string; stockItemId: string; qty: number; note?: string | null },
  ctx: Ctx,
) {
  const record = await loadRecordForWrite(recordId, ctx);
  assertDraft(record);
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new RecordError("bad_qty");
  const kind = input.kind as "opening" | "given" | "received" | "returned";
  if (!["opening", "given", "received", "returned"].includes(kind)) throw new RecordError("bad_qty");

  const movement = await prisma.recordMovement.create({
    data: {
      weeklyRecordId: record.id,
      kind,
      stockItemId: input.stockItemId,
      quantity: input.qty,
      occurredAt: new Date(),
      note: input.note ?? null,
    },
  });
  await recordAudit({
    accountId: ctx.userId,
    action: "record_movement_added",
    entity: "weekly_record",
    entityId: record.id,
    after: { kind, stockItemId: input.stockItemId, qty: input.qty },
  });
  return movement;
}

export async function addRecordPayment(
  recordId: string,
  input: { kind: string; amount: number; paidOnIso?: string; note?: string | null },
  ctx: Ctx,
) {
  const record = await loadRecordForWrite(recordId, ctx);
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
  const record = await loadRecordForWrite(recordId, ctx);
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

/** Material rows for the footer: agent list, falling back to rate-carrying raws. */
async function footerMaterials(agentId: string): Promise<
  { stockItemId: string; code: string; rate: number }[]
> {
  const assigned = await prisma.agentMaterial.findMany({
    where: { agentId, isActive: true },
    include: { stockItem: { select: { id: true, code: true, consumptionPerPic: true, isActive: true } } },
  });
  const fromAgent = assigned
    .filter((a) => a.stockItem.isActive)
    .map((a) => ({
      stockItemId: a.stockItem.id,
      code: a.stockItem.code,
      rate: Number(a.stockItem.consumptionPerPic ?? 0),
    }));
  if (fromAgent.length > 0) return fromAgent;

  // Fallback before per-agent lists are configured: every active raw with a rate.
  const raws = await prisma.stockItem.findMany({
    where: { deletedAt: null, isActive: true, kind: "raw", consumptionPerPic: { not: null } },
    select: { id: true, code: true, consumptionPerPic: true },
    orderBy: { code: "asc" },
  });
  return raws.map((r) => ({ stockItemId: r.id, code: r.code, rate: Number(r.consumptionPerPic ?? 0) }));
}

async function prevDueFor(record: { registerBookId: string | null; agentId: string; weekStart: Date }): Promise<number> {
  const prevRecord = await prisma.weeklyRecord.findFirst({
    where: {
      // A bookless record (opened from the agent page) chains DUE across the
      // agent's whole history; book records keep their book scope for now.
      ...(record.registerBookId ? { registerBookId: record.registerBookId } : {}),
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
    stockItem: { code: string; nameEn: string };
  }[];
  payments: { id: string; kind: string; amount: number; paidOn: Date; note: string | null }[];
  materials: { stockItemId: string; code: string }[];
  footer: ReturnType<typeof computeFooter>;
  canEdit: boolean;
};

/** Full sheet state + live footer (recomputed from DB on every read). */
export async function getRecordDetail(recordId: string, ctx: Ctx): Promise<RecordDetail> {
  const record = await loadRecordForRead(recordId, ctx);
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
    const received = movements
      .filter((mv) => mv.kind === "received" && mv.stockItemId === m.stockItemId)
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
  const visible =
    !record.registerBook ||
    ctx.canAssign ||
    record.registerBook.staffAccountId === ctx.userId ||
    record.registerBook.staffAccountId === null;
  if (!visible) throw new RecordError("forbidden");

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
  const record = await loadRecordForWrite(recordId, ctx);
  if (record.status !== "open") throw new RecordError("closed");
  if (!record.isFinal) throw new RecordError("not_final");

  const detail = await getRecordDetail(recordId, ctx);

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
  if (!ctx.canAssign) throw new RecordError("forbidden"); // admin-only (PLAN M10)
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
