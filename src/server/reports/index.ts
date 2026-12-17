import { prisma } from "@/lib/db";
import { listBalances } from "@/server/stock/movements";
import { listBatches } from "@/server/stock/recipes";
import { computeSettlement } from "@/server/agents/settlement";
import { listDispatches } from "@/server/agents/dispatches";
import { agentSheetsToSheet, buildAgentReport } from "./agent-sheets";

/**
 * Report definitions (PLAN §5.7 / M9). Every report fetches data into a
 * neutral ReportSheet { title, meta, sections, totals } that the Excel and
 * PDF writers render - fetch once, serialize twice.
 *
 * Async by design (PLAN §3 constraint 1): the page enqueues a JobQueue row,
 * generation runs inline when fast, and the Hostinger cron endpoint retries
 * whatever is still pending.
 */

export type Cell = string | number;
export type ReportSection = { heading?: string; columns: string[]; rows: Cell[][] };
export type ReportSheet = {
  title: string;
  meta: string[];
  sections: ReportSection[];
  totals?: string[];
  generatedAt: Date;
};

export type ReportParams = Record<string, string>;

function dateRange(params: ReportParams): { from: Date; to: Date } {
  const from = params.from ? new Date(params.from) : new Date(Date.now() - 30 * 86_400_000);
  const to = params.to ? new Date(params.to) : new Date();
  return { from, to };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Fetchers
// ---------------------------------------------------------------------------

async function stockLedger(params: ReportParams): Promise<ReportSheet> {
  const { from, to } = dateRange(params);
  const movements = await prisma.stockMovement.findMany({
    where: { occurredAt: { gte: from, lte: new Date(to.getTime() + 86_400_000) } },
    orderBy: { occurredAt: "asc" },
    include: {
      stockItem: { select: { code: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
      enteredBy: { select: { name: true } },
    },
  });
  return {
    title: "Stock ledger",
    meta: [`Period: ${iso(from)} → ${iso(to)}`, `Rows: ${movements.length}`],
    sections: [
      {
        columns: ["Date", "Type", "Item", "Warehouse", "Qty", "Unit", "By", "Note"],
        rows: movements.map((m) => [
          iso(m.occurredAt),
          m.kind,
          m.stockItem.code,
          m.warehouse.code,
          Number(m.quantity),
          m.stockItem.uom.code,
          m.enteredBy?.name ?? "",
          m.note ?? "",
        ]),
      },
    ],
    totals: [],
    generatedAt: new Date(),
  };
}

async function stockBalances(): Promise<ReportSheet> {
  const rows = await listBalances();
  const low = rows.filter((r) => r.reorderLevel !== null && r.quantity <= r.reorderLevel);
  return {
    title: "Stock balances",
    meta: [`Items: ${rows.filter((r) => r.quantity !== 0).length} with stock`, `Low stock: ${low.length}`],
    sections: [
      {
        columns: ["Item", "Name", "Warehouse", "Quantity", "Unit", "Reorder", "Status"],
        rows: rows.map((r) => [
          r.itemCode,
          r.itemNameEn,
          r.warehouseCode,
          r.quantity,
          r.uomCode,
          r.reorderLevel ?? "",
          r.reorderLevel !== null && r.quantity <= r.reorderLevel ? "LOW" : "",
        ]),
      },
    ],
    generatedAt: new Date(),
  };
}

async function weeklyRegister(params: ReportParams): Promise<ReportSheet> {
  const record = await prisma.weeklyRecord.findUnique({
    where: { id: params.recordId ?? "" },
    include: {
      agent: { select: { name: true, code: true, payPerBiri: true } },
      dailyEntries: { orderBy: { entryDate: "asc" } },
      closings: { orderBy: { computedAt: "desc" }, take: 1 },
      materials: { include: { stockItem: { select: { code: true } } } },
    },
  });
  if (!record) throw new Error("record_not_found");

  const closing = record.closings[0];
  const net = record.dailyEntries.reduce((a, e) => a + Number(e.netQty), 0);
  const scrap = record.dailyEntries.reduce((a, e) => a + Number(e.scrapQty), 0);

  return {
    title: `Register ${record.recordCode} — ${record.agent.name}`,
    meta: [
      `Agent: ${record.agent.name} (${record.agent.code})`,
      `Week: ${iso(record.weekStart)} → ${iso(record.weekEnd)}`,
      `Status: ${record.status}${record.isFinal ? " / final" : ""}`,
    ],
    sections: [
      {
        heading: "Daily entries",
        columns: ["Date", "Net", "Scrap", "Total"],
        rows: record.dailyEntries.map((e) => [
          iso(e.entryDate),
          Number(e.netQty),
          Number(e.scrapQty),
          Number(e.totalQty),
        ]),
      },
      {
        heading: "Materials",
        columns: ["Material", "Provided", "Expense (খরচ)", "Balance (জের)"],
        rows: record.materials.map((m) => [
          m.stockItem.code,
          Number(m.provided),
          Number(m.expense),
          Number(m.balance),
        ]),
      },
    ],
    totals: [
      `Net: ${net}  Scrap: ${scrap}  Scrap%: ${net + scrap > 0 ? ((scrap / (net + scrap)) * 100).toFixed(2) : 0}%`,
      closing
        ? `হপ্তা: ${Number(closing.haptaEarned)}  Total Pay: ${Number(closing.totalPay)}  DUE: ${Number(closing.due)}`
        : "(week not closed - footer incomplete)",
    ],
    generatedAt: new Date(),
  };
}

async function scrapAnalysis(params: ReportParams): Promise<ReportSheet> {
  const { from, to } = dateRange(params);
  const records = await prisma.weeklyRecord.findMany({
    where: { weekStart: { gte: from, lte: to } },
    orderBy: { weekStart: "asc" },
    include: {
      agent: { select: { name: true } },
      dailyEntries: { select: { netQty: true, scrapQty: true } },
    },
  });
  const rows = records.map((r) => {
    const net = r.dailyEntries.reduce((a, e) => a + Number(e.netQty), 0);
    const scrap = r.dailyEntries.reduce((a, e) => a + Number(e.scrapQty), 0);
    const total = net + scrap;
    return [
      r.agent.name,
      iso(r.weekStart),
      net,
      scrap,
      total > 0 ? `${((scrap / total) * 100).toFixed(2)}%` : "—",
    ];
  });
  return {
    title: "Scrap % analysis",
    meta: [`Period: ${iso(from)} → ${iso(to)}`, `Records: ${records.length}`],
    sections: [{ columns: ["Agent", "Week", "Net", "Scrap", "Scrap %"], rows }],
    generatedAt: new Date(),
  };
}

async function agentStatement(params: ReportParams): Promise<ReportSheet> {
  const settlement = await computeSettlement(params.agentId ?? "", params.weekStart ?? "");
  const dispatches = await listDispatches(params.agentId, 100);
  const agent = await prisma.agent.findUniqueOrThrow({
    where: { id: params.agentId ?? "" },
    select: { name: true, code: true },
  });
  return {
    title: `Agent statement — ${agent.name} (${agent.code})`,
    meta: [
      `Week: ${settlement.weekStart} → ${settlement.weekEnd}`,
      `Pay per biri: ${settlement.rate}`,
    ],
    sections: [
      {
        heading: "Estimate (limiting material)",
        columns: ["Material", "Provided", "Rate/biri", "Estimate"],
        rows: settlement.materials.map((m) => [
          m.code,
          m.provided,
          m.rate,
          m.provided > 0 ? m.expected : "",
        ]),
      },
      {
        heading: "Dispatches",
        columns: ["Date", "Status", "Item", "Sent", "Returned"],
        rows: dispatches.flatMap((d) =>
          d.items.map((i) => [
            iso(d.dispatchedAt),
            d.status,
            i.stockItem.code,
            Number(i.qtySent),
            Number(i.qtyReturned),
          ]),
        ),
      },
    ],
    totals: [
      `Expected: ${settlement.expectedBiri}  Actual (standard): ${settlement.actualBiri}  Scrap: ${settlement.scrapBiri}`,
      `Carried shortfall: ${settlement.carryInShortfall}  Shortfall: ${settlement.shortfall}  Excess: ${settlement.excessBiri}`,
      `হপ্তা: ${settlement.hapta}  Register DUE: ${settlement.dues}`,
    ],
    generatedAt: new Date(),
  };
}

async function packagingSummary(params: ReportParams): Promise<ReportSheet> {
  const { from, to } = dateRange(params);
  const entries = await prisma.packagingEntry.findMany({
    where: { entryDate: { gte: from, lte: new Date(to.getTime() + 86_400_000) } },
    orderBy: { entryDate: "asc" },
  });
  const sum = (f: (e: (typeof entries)[number]) => number) =>
    entries.reduce((a, e) => a + f(e), 0);
  return {
    title: "Packaging summary",
    meta: [`Period: ${iso(from)} → ${iso(to)}`, `Days: ${entries.length}`],
    sections: [
      {
        columns: ["Date", "Bindu", "Gram", "Filter", "Other", "Total Pic", "Bag", "Work", "Pay", "Balance"],
        rows: entries.map((e) => [
          iso(e.entryDate),
          Number(e.bindu),
          Number(e.gram),
          Number(e.filter),
          Number(e.other),
          Number(e.totalPic),
          Number(e.bag),
          Number(e.work),
          Number(e.payAmount),
          Number(e.balance),
        ]),
      },
    ],
    totals: [
      `Bindu: ${sum((e) => Number(e.bindu))}  Gram: ${sum((e) => Number(e.gram))}  Filter: ${sum((e) => Number(e.filter))}  Other: ${sum((e) => Number(e.other))}`,
      `Total Pic: ${sum((e) => Number(e.totalPic))}  Work: ${sum((e) => Number(e.work))}  Pay: ${sum((e) => Number(e.payAmount))}`,
    ],
    generatedAt: new Date(),
  };
}

async function paymentLedger(params: ReportParams): Promise<ReportSheet> {
  const { from, to } = dateRange(params);
  const payments = await prisma.paymentRecord.findMany({
    where: { paidOn: { gte: from, lte: new Date(to.getTime() + 86_400_000) } },
    orderBy: { paidOn: "asc" },
    include: { recordedBy: { select: { name: true } } },
  });
  const byKind = new Map<string, number>();
  for (const p of payments) {
    byKind.set(p.kind, (byKind.get(p.kind) ?? 0) + Number(p.amount));
  }
  return {
    title: "Payment ledger",
    meta: [`Period: ${iso(from)} → ${iso(to)}`, `Rows: ${payments.length}`],
    sections: [
      {
        columns: ["Date", "Party type", "Party", "Kind", "Amount", "Method", "By", "Note"],
        rows: payments.map((p) => [
          iso(p.paidOn),
          p.partyType,
          p.partyId,
          p.kind,
          Number(p.amount),
          p.method,
          p.recordedBy?.name ?? "",
          p.note ?? "",
        ]),
      },
    ],
    totals: [...byKind.entries()].map(([k, v]) => `${k}: ${v}`),
    generatedAt: new Date(),
  };
}

async function productionBatches(): Promise<ReportSheet> {
  const batches = await listBatches(200);
  return {
    title: "Production batches",
    meta: [`Batches: ${batches.length}`],
    sections: [
      {
        columns: ["Batch", "Recipe", "Warehouse", "Input", "Output", "Loss", "Yield %", "Produced"],
        rows: batches.map((b) => {
          const input = Number(b.inputQty);
          return [
            b.batchNo,
            b.recipe.code,
            b.warehouse.code,
            input,
            Number(b.outputQty),
            Number(b.lossQty),
            input > 0 ? `${((Number(b.outputQty) / input) * 100).toFixed(1)}%` : "—",
            iso(b.producedAt),
          ];
        }),
      },
    ],
    generatedAt: new Date(),
  };
}

async function auditTrail(params: ReportParams): Promise<ReportSheet> {
  const { from, to } = dateRange(params);
  const entries = await prisma.auditLog.findMany({
    where: { createdAt: { gte: from, lte: new Date(to.getTime() + 86_400_000) } },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: { account: { select: { name: true } } },
  });
  return {
    title: "Audit trail",
    meta: [`Period: ${iso(from)} → ${iso(to)}`, `Rows: ${entries.length} (max 500)`],
    sections: [
      {
        columns: ["Time", "User", "Action", "Entity", "IP"],
        rows: entries.map((e) => [
          e.createdAt.toISOString().slice(0, 16).replace("T", " "),
          e.account?.name ?? "system",
          e.action,
          e.entity,
          e.ip ?? "",
        ]),
      },
    ],
    generatedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** The /agent-report page's sheet blocks, exported through the queue. */
async function agentSheetReport(params: ReportParams): Promise<ReportSheet> {
  const { from, to } = dateRange(params);
  const report = await buildAgentReport({
    agentId: params.agentId ?? "",
    from: iso(from),
    to: iso(to),
  });
  return agentSheetsToSheet(report);
}

export type ReportDef = {
  key: string;
  labelEn: string;
  labelBn: string;
  /** Extra params beyond from/to (selects resolved by the page). */
  needs: ("recordId" | "agentId" | "weekStart")[];
  fetch: (params: ReportParams) => Promise<ReportSheet>;
};

export const REPORTS: ReportDef[] = [
  { key: "stock_ledger", labelEn: "Stock ledger", labelBn: "স্টক লেজার", needs: [], fetch: stockLedger },
  { key: "stock_balances", labelEn: "Stock balances", labelBn: "স্টক ব্যালান্স", needs: [], fetch: stockBalances },
  { key: "weekly_register", labelEn: "Weekly register", labelBn: "সাপ্তাহিক রেজিস্টার", needs: ["recordId"], fetch: weeklyRegister },
  { key: "scrap_analysis", labelEn: "Scrap % analysis", labelBn: "ছাট % বিশ্লেষণ", needs: [], fetch: scrapAnalysis },
  { key: "agent_statement", labelEn: "Agent statement", labelBn: "এজেন্ট হিসাব", needs: ["agentId", "weekStart"], fetch: agentStatement },
  { key: "packaging_summary", labelEn: "Packaging summary", labelBn: "প্যাকেজিং সারসংক্ষেপ", needs: [], fetch: packagingSummary },
  { key: "payment_ledger", labelEn: "Payment ledger", labelBn: "পেমেন্ট লেজার", needs: [], fetch: paymentLedger },
  { key: "production_batches", labelEn: "Production batches", labelBn: "প্রোডাকশন ব্যাচ", needs: [], fetch: productionBatches },
  { key: "audit_trail", labelEn: "Audit trail", labelBn: "অডিট ট্রেইল", needs: [], fetch: auditTrail },
  { key: "agent_sheets", labelEn: "Agent sheet", labelBn: "এজেন্ট শিট", needs: ["agentId"], fetch: agentSheetReport },
];

export function getReport(key: string): ReportDef | undefined {
  return REPORTS.find((r) => r.key === key);
}
