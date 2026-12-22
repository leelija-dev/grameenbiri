import { prisma } from "@/lib/db";
import type { FooterResult } from "@/server/registers/formulas";
import { liveFootersForAgent } from "@/server/registers/records";

import type { Cell, ReportRow, ReportSheet, RowStyle } from "./sheet";
import { PALETTE } from "./sheet";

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
 *   - the opening row shows last week's LIVE balance per material (the
 *     carry, from the footer chain) plus anything dated outside the visible
 *     days, so it reflects what was carried into the filtered range
 *   - the footer (ইজলা / ছাঁটি% / খরচ / জের / DUE) is the week's LIVE footer
 *     from `liveFootersForAgent` - the exact numbers the entry page reads -
 *     so over clipped weeks the `partial` badge explains any difference
 *     against the visible days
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
  /** An earlier week exists - its live balance is this block's opening. */
  carry: boolean;
  /** The range clips this week (partial week - footer stays full-week). */
  partial: boolean;
  /** Opening row: last week's live balance + everything dated outside the days. */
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

  // Records whose week OVERLAPS the range, ascending - one block each -
  // plus the agent's live footer chain (the single source of every footer
  // and opening value this report shows).
  const [chain, records] = await Promise.all([
    liveFootersForAgent(agent.id),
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
  const codeById = new Map(chain.materials.map((m) => [m.stockItemId, m.code]));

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

    // This week's place in the live chain: its footer, and the previous
    // week's footer (whose balance IS this week's opening).
    const chainRow = chain.rows.find((r) => r.id === record.id);
    if (!chainRow) continue;

    // The opening row: last week's live balance per material (the carry),
    // then real rows dated outside the visible days (or stray opening rows).
    const openingMovements: SheetMovement[] = (chainRow.prev?.materials ?? [])
      .filter((m) => Number(m.balance) !== 0)
      .map((m) => ({
        stockItemId: m.stockItemId,
        code: codeById.get(m.stockItemId) ?? m.stockItemId,
        kind: "opening" as const,
        qty: Number(m.balance),
        note: null,
        iso: weekStartIso,
      }));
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

    blocks.push({
      recordId: record.id,
      recordCode: record.recordCode,
      weekStart: weekStartIso,
      weekEnd: weekEndIso,
      carry: chainRow.prev !== null,
      partial: rangeStartIso !== weekStartIso || rangeEndIso !== weekEndIso,
      openingMovements,
      openingPayments,
      days,
      trailingPayments,
      totals,
      footer: chainRow.footer,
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
    materials: chain.materials.map((m) => ({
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

/** Latin-grouped, matching formatNum("en") on the page: 18320 -> 18,320. */
const fmt = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 10 });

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

  // The page's two-row header (sheet-block.tsx): the agent's name spans the
  // date/net/scrap/total columns, material names sit above their columns,
  // and the labels row below carries Date/Net/Scrap/Total.
  const headerRows: ReportRow[] = [
    [
      "",
      { v: `Name: ${report.agent.name}`, span: 3 },
      "",
      ...report.materials.map((m) => `${m.nameBn} (${m.uomCode})`),
      "টাকা",
      "মন্তব্য",
    ],
    ["তারিখ", "নিট", "ছাঁট", "যোগ্য", "", ...report.materials.map(() => ""), "", ""],
  ];

  // Relative widths echoing the page's auto layout: narrow labels, wide
  // remarks (the last column carries notes and stray movements).
  const columnWidths = [
    1.05, 0.95, 0.95, 1.05, 0.7,
    ...report.materials.map(() => 1.45),
    1.6,
    2.4,
  ];

  const sections = report.blocks.map((b) => {
    const rows: ReportRow[] = [];
    const rowStyles: (RowStyle | undefined)[] = [];
    const push = (cells: Cell[], style?: RowStyle) => {
      rows.push(cells);
      rowStyles.push(style);
    };

    // Opening row: carry-forward (plus anything dated outside the range).
    push(
      [
        "",
        "",
        "",
        "",
        "Opening",
        ...report.materials.map((m) => cellSum(b.openingMovements, m.stockItemId)),
        b.openingPayments.map((p) => `${PAY_SHORT[p.kind]} ${fmt(p.amount)}`).join(" · "),
        join(
          // "carry-forward" is the automatic note on every carried opening -
          // noise on a report that already shows the opening source.
          ...b.openingMovements.map((mv) =>
            mv.note && mv.note !== "carry-forward" ? mv.note : null,
          ),
          ...b.openingPayments.map((p) => p.note),
          orphanText(b.openingMovements, materialIds),
        ),
      ],
      { bg: PALETTE.muted50 },
    );

    // Visible days.
    for (const d of b.days) {
      push([
        d.label,
        nz(d.net),
        nz(d.scrap),
        nz(d.total),
        "",
        ...report.materials.map((m) => cellSum(d.movements, m.stockItemId)),
        d.payments.map((p) => `${PAY_SHORT[p.kind]} ${fmt(p.amount)}`).join(" · "),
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
      push([
        p.label,
        "",
        "",
        "",
        "",
        ...report.materials.map(() => ""),
        `${PAY_SHORT[p.kind]} ${fmt(p.amount)}`,
        p.note ?? "",
      ]);
    }

    // মোট row - visible sums, register-provided material totals, Total Pay.
    push(
      [
        "মোট",
        b.totals.net,
        b.totals.scrap,
        b.totals.total,
        "×",
        ...b.footer.materials.map((f) => f.provided),
        `Total Pay ${fmt(b.footer.totalPay)}`,
        "",
      ],
      { bg: PALETTE.muted, bold: true },
    );

    // Footer: ইজলা / ছাঁটি% / খরচ / DUE-OR-ADV, then জের. The money cell is
    // tinted green (ADV) or red (DUE) like the page's badge.
    const dueNegative = b.footer.due < 0;
    push(
      [
        { v: "ইজলা", bold: true },
        { v: b.footer.hapta, bold: true },
        "ছাঁটি %",
        `${b.footer.scrapPct}%`,
        "খরচ",
        ...b.footer.materials.map((f) => f.expense),
        {
          v: dueNegative ? `DUE: ${fmt(b.footer.due)}` : `ADV.: ${fmt(b.footer.due)}`,
          bg: dueNegative ? PALETTE.destructiveTint : PALETTE.successTint,
          color: dueNegative ? PALETTE.destructive : PALETTE.success,
          bold: true,
        },
        "",
      ],
      { bg: PALETTE.primaryTint },
    );
    push(
      [
        "",
        "",
        "",
        "",
        "জের",
        ...b.footer.materials.map((f) => f.balance),
        "",
        "",
      ],
      { bg: PALETTE.primaryTint },
    );

    return {
      heading: `Sl. ${b.recordCode} — ${report.agent.name} (${b.weekStart} → ${b.weekEnd})${
        b.partial ? " · partial" : ""
      }`,
      columns,
      headerRows,
      columnWidths,
      rows,
      rowStyles,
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
