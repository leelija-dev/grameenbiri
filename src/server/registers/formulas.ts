/**
 * Register footer formulas (PLAN §5.3) - the math from the client's
 * spreadsheet, extracted as pure functions so tests pin them exactly.
 *
 *   netTotal / scrapTotal  = sums of daily pic rows
 *   scrapPct               = scrap / (net + scrap) × 100
 *   হপ্তা (hapta)          = netTotal × agent.pay_per_biri   (scraps paid 0)
 *   Total Pay              = Σ all payment rows (pre_adv, advance, payment, a_c_pay)
 *   DUE                    = prevDue + Total Pay − হপ্তা      (cumulative, carries
 *                            across weeks; negative = unpaid to the agent)
 *   per material:
 *     provided             = opening + Σ given (দেওয়া; legacy `received` rows count too)
 *     খরচ (expense)       = (netTotal + scrapTotal) × item.consumption_per_pic
 *     জের (balance)        = provided − খরচ   → next week's opening
 */

const QTY = (v: number) => Math.round(v * 1000) / 1000; // DECIMAL 18,3
const MONEY = (v: number) => Math.round(v * 100) / 100; // DECIMAL 18,2
const PCT = (v: number) => Math.round(v * 10000) / 10000; // DECIMAL 8,4

export type DailyEntryInput = { net: number; scrap: number };

export type MaterialInput = {
  stockItemId: string;
  /** Opening balance carried into this week (জের of previous week / manual). */
  opening: number;
  /** Σ given (দেওয়া) movements this week; `received` field name kept for legacy rows. */
  received: number;
  /** consumptionPerPic: amount needed for one biri. */
  rate: number;
};

export type FooterResult = {
  netTotal: number;
  scrapTotal: number;
  total: number;
  scrapPct: number;
  hapta: number;
  totalPay: number;
  due: number;
  materials: {
    stockItemId: string;
    provided: number;
    expense: number;
    balance: number;
    rateUsed: number;
  }[];
};

export type FooterInput = {
  entries: DailyEntryInput[];
  materials: MaterialInput[];
  /** Payment amounts this week (all kinds). */
  payments: number[];
  /** DUE carried in from the previous week (live, never snapshotted). */
  prevDue: number;
  /** agent.pay_per_biri. */
  payPerBiri: number;
};

export function computeFooter(input: FooterInput): FooterResult {
  let netTotal = 0;
  let scrapTotal = 0;
  for (const e of input.entries) {
    netTotal += e.net;
    scrapTotal += e.scrap;
  }
  netTotal = QTY(netTotal);
  scrapTotal = QTY(scrapTotal);
  const total = QTY(netTotal + scrapTotal);
  const scrapPct = total > 0 ? PCT((scrapTotal / total) * 100) : 0;

  const hapta = MONEY(netTotal * input.payPerBiri);
  const totalPay = MONEY(input.payments.reduce((a, b) => a + b, 0));
  // Cumulative: last week's DUE carries in, this week's pay adds, হপ্তা subtracts.
  const due = MONEY(input.prevDue + totalPay - hapta);

  const materials = input.materials.map((m) => {
    const provided = QTY(m.opening + m.received);
    const expense = QTY(total * m.rate);
    const balance = QTY(provided - expense);
    return {
      stockItemId: m.stockItemId,
      provided,
      expense,
      balance,
      rateUsed: m.rate,
    };
  });

  return { netTotal, scrapTotal, total, scrapPct, hapta, totalPay, due, materials };
}

/** Week boundaries for a given start day (0=Sun..6=Sat). */
export function weekBounds(date: Date, startDay: number): { start: Date; end: Date } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dow = d.getUTCDay();
  const delta = (dow - startDay + 7) % 7;
  const start = new Date(d.getTime() - delta * 86_400_000);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  return { start, end };
}

/** Sl. No. display code: "01", "02", ... within (book, week). */
export function recordCodeFor(index: number): string {
  return String(index + 1).padStart(2, "0");
}
