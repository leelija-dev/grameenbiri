import { prisma } from "@/lib/db";
import { computeFooter, type FooterResult, type MaterialInput } from "@/server/registers/formulas";
import { footerMaterials, prevDueFor } from "@/server/registers/records";

import type { Cell, ReportSheet } from "./index";

/**
 * Agent sheet report (PLAN M9 add-on): ONE block per weekly record of ONE
 * agent inside a date range, laid out like the client's spreadsheet - the
 * same sheet the agent workspace edits, stacked week after week.
 *
 * Two consumers share this one builder (fetch once, render twice):
 *   - the /agent-report page (HTML, styled like the spreadsheet)
 *   - the report queue's Excel/PDF export (`agent_sheets`)
 *
 * Range rules (client decisions, 2026-12-17):
 *   - daily rows are CLIPPED to from..to; a clipped week gets `partial: true`
 *   - the opening row always shows: kind=opening (the carry-forward from the
 *     previous week) plus anything dated outside the visible days, so the
 *     opening reflects what was carried into the filtered range
 *   - the footer (ইজলা / ছাঁটি% / খরচ / জের / DUE) is the REGISTER'S full-week
 *     footer, recomputed with the exact computeFooter path the register sheet
 *     uses - over whole weeks it ties out to the digit, over clipped weeks the
 *     `partial` badge explains the difference
 */

export class AgentReportError extends Error {
  constructor(public code: "agent_not_found" | "bad_range") {
    super(code);
    this.name = "AgentReportError";
  }
}

// ---------------------------------------------------------------------------
// Types (shared by the page and the export adapter)
// ---------------------------------------------------------------------------

export type SheetKind = "opening" | "given" | "received" | "returned";

export type SheetMovement = {
  stockItemId: string;
  /** Stock item code - shown when the movement has no column of its own. */
  code: string;
  kind: SheetKind;
  qty: number;
  note: string | null;
  /** occurredAt as YYYY-MM-DD (entry date, not the effective day). */
  iso: string;
};

export type SheetPayment = {
  kind: "pre_adv" | "advance" | "payment" | "a_c_pay";
  amount: number;
  note: string | null;
  /** paidOn as YYYY-MM-DD. */
  iso: string;
  /** Display label for that date ("24-Nov-26") - trailing rows need it. */
  label: string;
};

export type SheetDay = {
  iso: string;
  /** "16-Nov-26" - the spreadsheet's date format. */
  label: string;
  net: number | null;
  scrap: number | null;
  total: number | null;
  note: string | null;
  /** Non-opening movements dated this day, inside the range. */
  movements: SheetMovement[];
  payments: SheetPayment[];
};

export type SheetBlock = {
  recordId: string;
  recordCode: string;
  weekStart: string;
  weekEnd: string;
  status: "open" | "closed";
  isFinal: boolean;
  openingSource: "manual" | "carry";
  /** The range clips this week (partial week - footer stays full-week). */
  partial: boolean;
  /** Opening row: carry-forward + everything dated outside the visible days. */
  openingMovements: SheetMovement[];
  /** Payments dated before the range start (Excel's "Pre Adv" line). */
  openingPayments: SheetPayment[];
  days: SheetDay[];
  /** Payments dated after the range end - trailing dated rows. */
  trailingPayments: SheetPayment[];
  /** Sums of the VISIBLE days only (the মোট row). */
  totals: { net: number; scrap: number; total: number };
  /** Full-week register footer - same math as the agent workspace. */
  footer: FooterResult;
};

export type ReportMaterial = {
  stockItemId: string;
  code: string;
  nameBn: string;
  nameEn: string;
  uomCode: string;
  rate: number;
};

export type AgentReport = {
  agent: { id: string; code: string; name: string; payPerBiri: number };
  from: string;
  to: string;
  /** Column list - exactly the register footer's materials, same order. */
  materials: ReportMaterial[];
  blocks: SheetBlock[];
};

// ---------------------------------------------------------------------------
// Date helpers (the DB stores @db.Date as UTC midnight)
// ---------------------------------------------------------------------------

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function parseIso(s: string): Date | null {
  if (!ISO_DATE.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** "16-Nov-26" - matches the client's spreadsheet. */
function dayLabel(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${String(
    d.getUTCFullYear(),
  ).slice(2)}`;
}

function eachDay(start: Date, end: Date): Date[] {
  const out: Date[] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) {
    out.push(new Date(t));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export async function buildAgentReport(params: {
  agentId: string;
  from: string;
  to: string;
}): Promise<AgentReport> {
  const fromD = parseIso(params.from);
  const toD = parseIso(params.to);
  if (!fromD || !toD || params.from > params.to) throw new AgentReportError("bad_range");

  const agent = await prisma.agent.findFirst({
    where: { id: params.agentId, deletedAt: null },
    select: { id: true, code: true, name: true, payPerBiri: true },
  });
  if (!agent) throw new AgentReportError("agent_not_found");

  // Records whose week OVERLAPS the range, ascending - one block each.
  const [materials, records] = await Promise.all([
    footerMaterials(agent.id),
    prisma.weeklyRecord.findMany({
      where: {
        agentId: agent.id,
        weekStart: { lte: toD },
        weekEnd: { gte: fromD },
      },
      orderBy: { weekStart: "asc" },
      include: {
        dailyEntries: { orderBy: { entryDate: "asc" } },
        movements: {
          orderBy: { occurredAt: "asc" },
          include: { stockItem: { select: { code: true } } },
        },
        payments: { orderBy: { paidOn: "asc" } },
      },
    }),
  ]);

  const blocks: SheetBlock[] = [];

  for (const record of records) {
    const weekStartIso = iso(record.weekStart);
    const weekEndIso = iso(record.weekEnd);
    // The visible slice of this week inside the range.
    const rangeStartIso = weekStartIso > params.from ? weekStartIso : params.from;
    const rangeEndIso = weekEndIso < params.to ? weekEndIso : params.to;
    const visibleDates = eachDay(
      parseIso(rangeStartIso) ?? record.weekStart,
      parseIso(rangeEndIso) ?? record.weekEnd,
    );
    const visibleSet = new Set(visibleDates.map(iso));

    const toMovement = (mv: (typeof record.movements)[number]): SheetMovement => ({
      stockItemId: mv.stockItemId,
      code: mv.stockItem.code,
      kind: mv.kind,
      qty: Number(mv.quantity),
      note: mv.note,
      iso: iso(mv.occurredAt),
    });

    // Partition movements: opening (and anything dated outside the visible
    // days) lands on the opening row; the rest on their day.
    const openingMovements: SheetMovement[] = [];
    const dayMovements = new Map<string, SheetMovement[]>();
    for (const mv of record.movements) {
      const m = toMovement(mv);
      if (mv.kind === "opening" || !visibleSet.has(m.iso)) {
        openingMovements.push(m);
      } else {
        const list = dayMovements.get(m.iso) ?? [];
        list.push(m);
        dayMovements.set(m.iso, list);
      }
    }

    // Payments: before the range -> opening row, inside -> their day,
    // after the range -> trailing dated rows.
    const openingPayments: SheetPayment[] = [];
    const trailingPayments: SheetPayment[] = [];
    const dayPayments = new Map<string, SheetPayment[]>();
    for (const p of record.payments) {
      const pay: SheetPayment = {
        kind: p.kind,
        amount: Number(p.amount),
        note: p.note,
        iso: iso(p.paidOn),
        label: dayLabel(p.paidOn),
      };
      if (pay.iso < rangeStartIso) {
        openingPayments.push(pay);
      } else if (pay.iso > rangeEndIso) {
        trailingPayments.push(pay);
      } else {
        const list = dayPayments.get(pay.iso) ?? [];
        list.push(pay);
        dayPayments.set(pay.iso, list);
      }
    }

    // Only days that actually carry something become rows (the spreadsheet
    // skips empty days too); the opening row is always present.
    const days: SheetDay[] = [];
    for (const d of visibleDates) {
      const dIso = iso(d);
      const entry = record.dailyEntries.find((e) => iso(e.entryDate) === dIso);
      const mvts = dayMovements.get(dIso) ?? [];
      const pays = dayPayments.get(dIso) ?? [];
      if (!entry && mvts.length === 0 && pays.length === 0) continue;
      days.push({
        iso: dIso,
        label: dayLabel(d),
        net: entry ? Number(entry.netQty) : null,
        scrap: entry ? Number(entry.scrapQty) : null,
        total: entry ? Number(entry.totalQty) : null,
        note: entry?.note ?? null,
        movements: mvts,
        payments: pays,
      });
    }

    const totals = days.reduce(
      (acc, d) => ({
        net: round3(acc.net + (d.net ?? 0)),
        scrap: round3(acc.scrap + (d.scrap ?? 0)),
        total: round3(acc.total + (d.total ?? 0)),
      }),
      { net: 0, scrap: 0, total: 0 },
    );

    // The footer: identical inputs to getRecordDetail (ALL entries, opening +
    // given movements, ALL payments, DUE from the previous closing).
    const prevDue = await prevDueFor(record);
    const materialInputs: MaterialInput[] = materials.map((m) => {
      let opening = 0;
      let received = 0;
      for (const mv of record.movements) {
        if (mv.stockItemId !== m.stockItemId) continue;
        if (mv.kind === "opening") opening += Number(mv.quantity);
        // given = the current kind; received = legacy rows before the rename.
        else if (mv.kind === "given" || mv.kind === "received") received += Number(mv.quantity);
      }
      return { stockItemId: m.stockItemId, opening, received, rate: m.rate };
    });
    const footer = computeFooter({
      entries: record.dailyEntries.map((e) => ({ net: Number(e.netQty), scrap: Number(e.scrapQty) })),
      materials: materialInputs,
      payments: record.payments.map((p) => Number(p.amount)),
      prevDue,
      payPerBiri: Number(agent.payPerBiri),
    });

    blocks.push({
      recordId: record.id,
      recordCode: record.recordCode,
      weekStart: weekStartIso,
      weekEnd: weekEndIso,
      status: record.status,
      isFinal: record.isFinal,
      openingSource: record.openingSource,
      partial: rangeStartIso !== weekStartIso || rangeEndIso !== weekEndIso,
      openingMovements,
      openingPayments,
      days,
      trailingPayments,
      totals,
      footer,
    });
  }

  return {
    agent: {
      id: agent.id,
      code: agent.code,
      name: agent.name,
      payPerBiri: Number(agent.payPerBiri),
    },
    from: params.from,
    to: params.to,
    materials: materials.map((m) => ({
      stockItemId: m.stockItemId,
      code: m.code,
      nameBn: m.nameBn,
      nameEn: m.nameEn,
      uomCode: m.uomCode,
      rate: m.rate,
    })),
    blocks,
  };
}

// ---------------------------------------------------------------------------
// ReportSheet adapter (Excel / PDF export)
//
// Bengali labels on purpose: this report mirrors the client's Bengali
// spreadsheet, and the PDF embeds Noto Sans Bengali (reports/pdf.ts).
// ---------------------------------------------------------------------------

const PAY_SHORT: Record<SheetPayment["kind"], string> = {
  pre_adv: "Pre Adv",
  advance: "Adv",
  payment: "Pay",
  a_c_pay: "A/C PAY",
};

const KIND_SHORT: Record<SheetKind, string> = {
  opening: "Opening",
  given: "Given",
  received: "Received",
  returned: "Returned",
};

/** Cell value for a material column: the summed movements, "" when none. */
function cellSum(mvs: SheetMovement[], stockItemId: string): number | "" {
  const list = mvs.filter((mv) => mv.stockItemId === stockItemId);
  if (list.length === 0) return "";
  return round3(list.reduce((a, mv) => a + mv.qty, 0));
}

/** Movements with no column of their own, spelled out in the remarks cell. */
function orphanText(mvs: SheetMovement[], materialIds: Set<string>): string {
  return mvs
    .filter((mv) => !materialIds.has(mv.stockItemId))
    .map((mv) => `${mv.code} ${mv.qty} (${KIND_SHORT[mv.kind]})`)
    .join(" · ");
}

function join(...parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p)).join(" · ");
}

const nz = (v: number | null): number | "" => (v === null || v === 0 ? "" : v);

export function agentSheetsToSheet(report: AgentReport): ReportSheet {
  const materialIds = new Set(report.materials.map((m) => m.stockItemId));
  const columns = [
    "তারিখ",
    "নিট",
    "ছাঁট",
    "যোগ্য",
    "",
    ...report.materials.map((m) => `${m.nameBn} (${m.uomCode})`),
    "টাকা",
    "মন্তব্য",
  ];

  const sections = report.blocks.map((b) => {
    const rows: Cell[][] = [];

    // Opening row: carry-forward (plus anything dated outside the range).
    rows.push([
      "",
      "",
      "",
      "",
      "Opening",
      ...report.materials.map((m) => cellSum(b.openingMovements, m.stockItemId)),
      b.openingPayments.map((p) => `${PAY_SHORT[p.kind]} ${p.amount}`).join(" · "),
      join(
        // "carry-forward" is the automatic note on every carried opening -
        // noise on a report that already shows the opening source.
        ...b.openingMovements.map((mv) =>
          mv.note && mv.note !== "carry-forward" ? mv.note : null,
        ),
        ...b.openingPayments.map((p) => p.note),
        orphanText(b.openingMovements, materialIds),
      ),
    ]);

    // Visible days.
    for (const d of b.days) {
      rows.push([
        d.label,
        nz(d.net),
        nz(d.scrap),
        nz(d.total),
        "",
        ...report.materials.map((m) => cellSum(d.movements, m.stockItemId)),
        d.payments.map((p) => `${PAY_SHORT[p.kind]} ${p.amount}`).join(" · "),
        join(
          d.note,
          ...d.movements.map((mv) => mv.note),
          ...d.payments.map((p) => p.note),
          orphanText(d.movements, materialIds),
        ),
      ]);
    }

    // Payments dated after the range (Excel shows them with their date).
    for (const p of b.trailingPayments) {
      rows.push([
        p.label,
        "",
        "",
        "",
        "",
        ...report.materials.map(() => ""),
        `${PAY_SHORT[p.kind]} ${p.amount}`,
        p.note ?? "",
      ]);
    }

    // মোট row - visible sums, register-provided material totals, Total Pay.
    rows.push([
      "মোট",
      b.totals.net,
      b.totals.scrap,
      b.totals.total,
      "×",
      ...b.footer.materials.map((f) => f.provided),
      `Total Pay ${b.footer.totalPay}`,
      "",
    ]);

    // Footer: ইজলা / ছাঁটি% / খরচ / DUE-OR-ADV, then জের.
    rows.push([
      "ইজলা",
      b.footer.hapta,
      "ছাঁটি %",
      `${b.footer.scrapPct}%`,
      "খরচ",
      ...b.footer.materials.map((f) => f.expense),
      b.footer.due < 0 ? `DUE: ${b.footer.due}` : `ADV.: ${b.footer.due}`,
      "",
    ]);
    rows.push([
      "",
      "",
      "",
      "",
      "জের",
      ...b.footer.materials.map((f) => f.balance),
      "",
      "",
    ]);

    return {
      heading: `Sl. ${b.recordCode} — ${report.agent.name} (${b.weekStart} → ${b.weekEnd})${
        b.partial ? " · partial" : ""
      }`,
      columns,
      rows,
    };
  });

  return {
    title: `রেজিস্টার শিট — ${report.agent.name} (${report.from} → ${report.to})`,
    meta: [
      `Agent: ${report.agent.name} (${report.agent.code})`,
      `Period: ${report.from} → ${report.to}`,
      `Weeks: ${report.blocks.length}`,
      ...report.blocks
        .filter((b) => b.partial)
        .map((b) => `Partial week: Sl. ${b.recordCode} (${b.weekStart} → ${b.weekEnd})`),
    ],
    sections,
    generatedAt: new Date(),
  };
}
