import { prisma } from "@/lib/db";

/**
 * Unified payment history (Payments page).
 *
 * There is deliberately NO unified payments table: the money already lives
 * in four stores, so this service READ-TIME unions them into one normalized
 * shape instead of copying rows around (a copy would drift the moment a
 * purchase or packaging entry is corrected elsewhere):
 *
 *   raw_purchase    PurchaseReceipt - header totalAmount, else the sum of
 *                   the receipt's priced lines (StockMovement.lineAmount)
 *   return          purchase_return movements, valued against the receipt's
 *                   priced lines and scaled to the header total
 *   biri_agent      RecordPayment (the weekly register's agent payments)
 *   packaging_agent PackagingEntry with payAmount > 0
 *   miscellaneous   PaymentRecord - legacy party rows + new kind=misc rows
 *
 * Every source applies the same filters (date range / type / search) before
 * merging, and each source is capped at SOURCE_CAP rows so one runaway table
 * cannot stall the page; sort + pagination happen over the merged list.
 */

export const PAYMENT_CATEGORIES = [
  "raw_purchase",
  "return",
  "biri_agent",
  "packaging_agent",
  "miscellaneous",
] as const;
export type PaymentCategory = (typeof PAYMENT_CATEGORIES)[number];

/** The "type" filter: which kind of counterparty a payment went to. */
export const PAYMENT_TYPES = ["agent", "staff", "supplier", "packaging", "payee"] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

/** Per-source row cap for the merged list (see module comment). */
const SOURCE_CAP = 500;

export type PaymentHistoryFilters = {
  category?: PaymentCategory;
  type?: PaymentType;
  /** Free-text search over party/payee/supplier/remarks/note. */
  q?: string;
  /** Inclusive calendar dates (the service extends `to` to end of day). */
  from?: Date;
  to?: Date;
  take?: number;
  skip?: number;
};

export type PaymentHistoryRow = {
  /** Prefixed with the source so ids stay unique across the union. */
  id: string;
  category: PaymentCategory;
  date: Date;
  /** Counterparty display name; null when the source has none. */
  party: string | null;
  /** null when the source cannot value the row (shown as "—"). */
  amount: number | null;
  /** Only PaymentRecord rows carry a method. */
  method: string | null;
  /** Raw kind (RecordPaymentKind | PaymentKind) for the badge + filters. */
  kind: string | null;
  note: string | null;
  /** App-relative link to where the payment came from, when one exists. */
  href: string | null;
};

type SourceCtx = {
  q?: string;
  type?: PaymentType;
  from?: Date;
  to?: Date;
};

/** `to` arrives as a calendar date; make it inclusive of that whole day. */
function dateRange(ctx: SourceCtx) {
  if (!ctx.from && !ctx.to) return undefined;
  return {
    ...(ctx.from ? { gte: ctx.from } : {}),
    ...(ctx.to ? { lte: new Date(ctx.to.getTime() + 86_399_999) } : {}),
  };
}

async function fetchPurchases(ctx: SourceCtx): Promise<PaymentHistoryRow[]> {
  if (ctx.type && ctx.type !== "supplier") return [];
  const win = dateRange(ctx);
  const receipts = await prisma.purchaseReceipt.findMany({
    where: {
      ...(win ? { receiptDate: win } : {}),
      ...(ctx.q ? { OR: [{ supplier: { contains: ctx.q } }, { note: { contains: ctx.q } }] } : {}),
    },
    orderBy: [{ receiptDate: "desc" }, { createdAt: "desc" }],
    take: SOURCE_CAP,
    select: { id: true, supplier: true, receiptDate: true, note: true, totalAmount: true },
  });
  if (receipts.length === 0) return [];

  // Header-less receipts still count when their lines were priced.
  const unpricedIds = receipts.filter((r) => r.totalAmount == null).map((r) => r.id);
  const lineSums = new Map<string, number>();
  if (unpricedIds.length > 0) {
    const lines = await prisma.stockMovement.findMany({
      where: {
        kind: "purchase",
        refType: "purchase_receipt",
        refId: { in: unpricedIds },
        lineAmount: { not: null },
      },
      select: { refId: true, lineAmount: true },
    });
    for (const l of lines) {
      if (l.refId) lineSums.set(l.refId, (lineSums.get(l.refId) ?? 0) + Number(l.lineAmount));
    }
  }

  const rows: PaymentHistoryRow[] = [];
  for (const r of receipts) {
    const amount = r.totalAmount != null ? Number(r.totalAmount) : (lineSums.get(r.id) ?? null);
    if (amount == null || amount <= 0) continue;
    rows.push({
      id: `p:${r.id}`,
      category: "raw_purchase",
      date: r.receiptDate,
      party: r.supplier,
      amount,
      method: null,
      kind: null,
      note: r.note,
      href: "/stock/raw?tab=purchase",
    });
  }
  return rows;
}

/** One item+warehouse group of a receipt's purchase lines. */
type PurchaseGroup = { qty: number; value: number };

async function fetchReturns(ctx: SourceCtx): Promise<PaymentHistoryRow[]> {
  if (ctx.type && ctx.type !== "supplier") return [];
  const win = dateRange(ctx);
  const movements = await prisma.stockMovement.findMany({
    where: { kind: "purchase_return", ...(win ? { occurredAt: win } : {}) },
    orderBy: [{ occurredAt: "desc" }],
    take: SOURCE_CAP,
    select: {
      id: true,
      refId: true,
      stockItemId: true,
      warehouseId: true,
      quantity: true,
      occurredAt: true,
      note: true,
    },
  });
  if (movements.length === 0) return [];

  const refIds = [...new Set(movements.map((m) => m.refId).filter((r): r is string => !!r))];
  if (refIds.length === 0) return [];
  const receipts = await prisma.purchaseReceipt.findMany({
    where: {
      id: { in: refIds },
      ...(ctx.q ? { OR: [{ supplier: { contains: ctx.q } }, { note: { contains: ctx.q } }] } : {}),
    },
    select: { id: true, supplier: true, totalAmount: true },
  });
  if (receipts.length === 0) return [];
  const receiptById = new Map(receipts.map((r) => [r.id, r]));

  const lines = await prisma.stockMovement.findMany({
    where: {
      kind: "purchase",
      refType: "purchase_receipt",
      refId: { in: receipts.map((r) => r.id) },
    },
    select: { refId: true, stockItemId: true, warehouseId: true, quantity: true, lineAmount: true },
  });

  // receipt id -> item>warehouse -> purchased qty / priced value
  const byReceipt = new Map<string, Map<string, PurchaseGroup>>();
  for (const l of lines) {
    if (!l.refId) continue;
    let groups = byReceipt.get(l.refId);
    if (!groups) byReceipt.set(l.refId, (groups = new Map()));
    const key = `${l.stockItemId}>${l.warehouseId}`;
    const g = groups.get(key) ?? { qty: 0, value: 0 };
    g.qty += Number(l.quantity);
    if (l.lineAmount != null) g.value += Number(l.lineAmount);
    groups.set(key, g);
  }

  const rows: PaymentHistoryRow[] = [];
  for (const m of movements) {
    const receipt = m.refId ? receiptById.get(m.refId) : undefined;
    if (!receipt) continue; // receipt deleted / filtered out by search
    const groups = byReceipt.get(receipt.id);
    const group = groups?.get(`${m.stockItemId}>${m.warehouseId}`);
    if (!group || group.qty <= 0) continue;

    const frac = Math.min(Number(m.quantity) / group.qty, 1);
    let amount: number | null = null;
    if (group.value > 0) {
      amount = group.value * frac;
      // Link the return to the purchase amount: scale line values up to the
      // header total when the bill carried extra charges beyond the lines.
      const header = receipt.totalAmount != null ? Number(receipt.totalAmount) : null;
      const pricedTotal = [...(groups?.values() ?? [])].reduce((s, g) => s + g.value, 0);
      if (header != null && pricedTotal > 0) amount *= header / pricedTotal;
    } else if (receipt.totalAmount != null && groups && groups.size === 1 && frac >= 1) {
      // Legacy receipt without line prices, returned whole: the header total
      // IS the return value. Partial legacy returns cannot be valued -> null.
      amount = Number(receipt.totalAmount);
    }

    rows.push({
      id: `r:${m.id}`,
      category: "return",
      date: m.occurredAt,
      party: receipt.supplier,
      amount,
      method: null,
      kind: null,
      note: m.note,
      href: "/stock/raw?tab=purchase",
    });
  }
  return rows;
}

async function fetchAgentPayments(ctx: SourceCtx): Promise<PaymentHistoryRow[]> {
  if (ctx.type && ctx.type !== "agent") return [];
  const win = dateRange(ctx);
  const payments = await prisma.recordPayment.findMany({
    where: {
      ...(win ? { paidOn: win } : {}),
      ...(ctx.q
        ? {
            OR: [
              { note: { contains: ctx.q } },
              {
                weeklyRecord: {
                  agent: { OR: [{ name: { contains: ctx.q } }, { code: { contains: ctx.q } }] },
                },
              },
            ],
          }
        : {}),
    },
    orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
    take: SOURCE_CAP,
    select: {
      id: true,
      kind: true,
      amount: true,
      paidOn: true,
      note: true,
      weeklyRecord: { select: { agentId: true, agent: { select: { name: true } } } },
    },
  });

  return payments.map((p) => ({
    id: `a:${p.id}`,
    category: "biri_agent" as const,
    date: p.paidOn,
    party: p.weeklyRecord.agent.name,
    amount: Number(p.amount),
    method: null,
    kind: p.kind,
    note: p.note,
    href: `/agents/${p.weeklyRecord.agentId}`,
  }));
}

async function fetchPackagingPayments(ctx: SourceCtx): Promise<PaymentHistoryRow[]> {
  if (ctx.type && ctx.type !== "packaging") return [];
  const win = dateRange(ctx);
  const entries = await prisma.packagingEntry.findMany({
    where: {
      payAmount: { gt: 0 },
      // Pay date when set, otherwise fall back to the work date.
      ...(win ? { OR: [{ payDate: win }, { payDate: null, entryDate: win }] } : {}),
      ...(ctx.q ? { remarks: { contains: ctx.q } } : {}),
    },
    orderBy: [{ payDate: "desc" }, { entryDate: "desc" }, { createdAt: "desc" }],
    take: SOURCE_CAP,
    select: { id: true, entryDate: true, payDate: true, payAmount: true, remarks: true, packagingAgentId: true },
  });

  return entries.map((e) => ({
    id: `k:${e.id}`,
    category: "packaging_agent" as const,
    date: e.payDate ?? e.entryDate,
    party: null,
    amount: Number(e.payAmount),
    method: null,
    kind: null,
    note: e.remarks,
    // Entries are agent-wise: land on that agent's own register tab.
    href: `/packaging-agents/${e.packagingAgentId}?tab=entries`,
  }));
}

async function fetchMiscPayments(ctx: SourceCtx): Promise<PaymentHistoryRow[]> {
  if (ctx.type && (ctx.type === "supplier" || ctx.type === "packaging")) return [];
  const win = dateRange(ctx);
  const payments = await prisma.paymentRecord.findMany({
    where: {
      ...(win ? { paidOn: win } : {}),
      ...(ctx.type === "payee"
        ? { kind: "misc" as const }
        : ctx.type === "agent"
          ? { partyType: "agent" as const }
          : ctx.type === "staff"
            ? { partyType: "staff" as const }
            : {}),
      ...(ctx.q ? { OR: [{ payee: { contains: ctx.q } }, { note: { contains: ctx.q } }] } : {}),
    },
    orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
    take: SOURCE_CAP,
    select: {
      id: true,
      partyType: true,
      partyId: true,
      kind: true,
      amount: true,
      paidOn: true,
      method: true,
      payee: true,
      note: true,
    },
  });
  if (payments.length === 0) return [];

  // Legacy rows point at an agent/user id; resolve the display names once.
  const agentIds = [
    ...new Set(payments.filter((p) => p.partyType === "agent" && p.partyId).map((p) => p.partyId!)),
  ];
  const userIds = [
    ...new Set(payments.filter((p) => p.partyType === "staff" && p.partyId).map((p) => p.partyId!)),
  ];
  const [agents, users] = await Promise.all([
    agentIds.length
      ? prisma.agent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } })
      : [],
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
  ]);
  const nameOf = new Map<string, string>([
    ...agents.map((a) => [a.id, a.name] as const),
    ...users.map((u) => [u.id, u.name] as const),
  ]);

  return payments.map((p) => ({
    id: `m:${p.id}`,
    category: "miscellaneous" as const,
    date: p.paidOn,
    party: p.payee ?? (p.partyId ? (nameOf.get(p.partyId) ?? null) : null),
    amount: Number(p.amount),
    method: p.method,
    kind: p.kind,
    note: p.note,
    href: null,
  }));
}

const SOURCES: Record<PaymentCategory, (ctx: SourceCtx) => Promise<PaymentHistoryRow[]>> = {
  raw_purchase: fetchPurchases,
  return: fetchReturns,
  biri_agent: fetchAgentPayments,
  packaging_agent: fetchPackagingPayments,
  miscellaneous: fetchMiscPayments,
};

function byDateDesc(a: PaymentHistoryRow, b: PaymentHistoryRow): number {
  return (
    b.date.getTime() - a.date.getTime() ||
    a.category.localeCompare(b.category) ||
    a.id.localeCompare(b.id)
  );
}

function contextOf(filters: PaymentHistoryFilters): SourceCtx {
  const q = filters.q?.trim();
  return { q: q ? q : undefined, type: filters.type, from: filters.from, to: filters.to };
}

/** One page of the merged history plus the full (pre-slice) row count. */
export async function listPaymentHistory(filters: PaymentHistoryFilters = {}): Promise<{
  rows: PaymentHistoryRow[];
  total: number;
}> {
  const ctx = contextOf(filters);
  const categories = filters.category ? [filters.category] : [...PAYMENT_CATEGORIES];
  const groups = await Promise.all(categories.map((c) => SOURCES[c](ctx)));
  const rows = groups.flat().sort(byDateDesc);

  const skip = Math.max(0, filters.skip ?? 0);
  const take = filters.take ?? 25;
  return { rows: rows.slice(skip, skip + take), total: rows.length };
}

/** Per-category totals for the cards, respecting every filter but `category`. */
export async function paymentHistoryTotals(
  filters: PaymentHistoryFilters = {},
): Promise<{ category: PaymentCategory; total: number; count: number }[]> {
  const ctx = contextOf(filters);
  const groups = await Promise.all(PAYMENT_CATEGORIES.map((c) => SOURCES[c](ctx)));
  return PAYMENT_CATEGORIES.map((category, i) => ({
    category,
    total: groups[i].reduce((sum, r) => sum + (r.amount ?? 0), 0),
    count: groups[i].length,
  }));
}
