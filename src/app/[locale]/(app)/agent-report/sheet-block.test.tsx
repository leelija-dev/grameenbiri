// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AgentReport, SheetBlock } from "@/server/reports/agent-sheets";

import { SheetBlockView } from "./sheet-block";

/**
 * The spreadsheet mirror (client request 2026-12-17, pinned again for the
 * entry/visual split of 2026-12-19): ONE block per week must render the
 * client's layout - header, opening row with the LIVE carry, day rows,
 * মোট, and the footer rows (ইজলা / ছাঁটি% / খরচ / DUE / জের).
 *
 * Labels come from next-intl's mocked getTranslations (key identity), and
 * Num's useLocale is mocked to "en" - `next-intl`'s node-condition export
 * has no NextIntlClientProvider.
 */
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

const materials: AgentReport["materials"] = [
  {
    stockItemId: "i1",
    code: "E2E-TOBACCO",
    nameBn: "তামাক",
    nameEn: "Tobacco",
    uomCode: "gram",
    rate: 0.44,
  },
  {
    stockItemId: "i2",
    code: "E2E-LEAF",
    nameBn: "পাতা",
    nameEn: "Leaf",
    uomCode: "gram",
    rate: 0,
  },
];

const block: SheetBlock = {
  recordId: "r1",
  recordCode: "01",
  weekStart: "2026-12-07",
  weekEnd: "2026-12-13",
  carry: true,
  partial: false,
  openingMovements: [
    // The carried জের, synthesized from the previous week's live footer.
    { stockItemId: "i1", code: "E2E-TOBACCO", kind: "opening", qty: 1516, note: null, iso: "2026-12-07" },
  ],
  openingPayments: [
    { kind: "advance", amount: 41900, note: null, iso: "2026-12-01", label: "01-Dec-26" },
  ],
  days: [
    {
      iso: "2026-12-08",
      label: "08-Dec-26",
      net: 1000,
      scrap: 100,
      total: 1100,
      note: "carry day",
      movements: [
        { stockItemId: "i1", code: "E2E-TOBACCO", kind: "given", qty: 500, note: null, iso: "2026-12-08" },
      ],
      payments: [
        { kind: "a_c_pay", amount: 47500, note: null, iso: "2026-12-08", label: "08-Dec-26" },
      ],
    },
  ],
  trailingPayments: [],
  totals: { net: 1000, scrap: 100, total: 1100 },
  footer: {
    netTotal: 1000,
    scrapTotal: 100,
    total: 1100,
    scrapPct: 9.0909,
    hapta: 210,
    totalPay: 83700,
    due: -130,
    materials: [
      { stockItemId: "i1", provided: 2016, expense: 484, balance: 1532, rateUsed: 0.44 },
      { stockItemId: "i2", provided: 0, expense: 0, balance: 0, rateUsed: 0 },
    ],
  },
};

async function renderBlock(overrides: Partial<SheetBlock> = {}) {
  const ui = await SheetBlockView({
    block: { ...block, ...overrides },
    materials,
    agentName: "Service Agent",
  });
  return render(ui);
}

describe("SheetBlockView", () => {
  it("renders the block header with Sl. No. and the carried-opening badge", async () => {
    await renderBlock();

    expect(screen.getByText(/Sl\. 01/)).toBeInTheDocument();
    expect(screen.getByText("openingCarry")).toBeInTheDocument();
    expect(screen.queryByText("partial")).not.toBeInTheDocument();
    // Column headers: material name + UoM, money, remarks.
    expect(screen.getByText("Tobacco (gram)")).toBeInTheDocument();
    expect(screen.getByText("Leaf (gram)")).toBeInTheDocument();
  });

  it("renders the opening row, the day row and the money lines", async () => {
    await renderBlock();

    // Opening row: the carried জের (1516) and the carried advance line.
    expect(screen.getByText("1,516")).toBeInTheDocument();
    expect(screen.getByText("kindAdvance")).toBeInTheDocument();

    // Day row: date, net/scrap/total, the given movement, its payment, note.
    expect(screen.getByText("08-Dec-26")).toBeInTheDocument();
    expect(screen.getByText("carry day")).toBeInTheDocument();
    expect(screen.getByText("kindGiven")).toBeInTheDocument();
    expect(screen.getByText("kindAcPay")).toBeInTheDocument();

    // মোট row: visible sums (1,000 appears in the day row AND the total).
    expect(screen.getByText("rowTotal")).toBeInTheDocument();
    expect(screen.getAllByText("1,000")).toHaveLength(2);
    expect(screen.getByText("fTotalPay:")).toBeInTheDocument(); // mocked key + colon
    expect(screen.getByText("83,700")).toBeInTheDocument();
  });

  it("renders the footer rows: ইজলা / ছাঁটি% / খরচ / DUE / জের", async () => {
    await renderBlock();

    expect(screen.getByText("rowIjla")).toBeInTheDocument();
    expect(screen.getByText("fScrapPct")).toBeInTheDocument();
    expect(screen.getByText("fExpense")).toBeInTheDocument();
    // Negative due -> the red DUE branch, not ADV.
    expect(screen.getByText(/DUE:/)).toBeInTheDocument();
    expect(screen.queryByText(/ADV\.:/)).not.toBeInTheDocument();
    // জের row: the per-material balances.
    expect(screen.getByText("fBalance")).toBeInTheDocument();
    expect(screen.getByText("1,532")).toBeInTheDocument();
  });

  it("badges a clipped week as partial", async () => {
    await renderBlock({ partial: true });
    expect(screen.getByText("partial")).toBeInTheDocument();
  });

  it("badges a first week (no earlier record) with the manual opening", async () => {
    await renderBlock({ carry: false, openingMovements: [] });
    expect(screen.getByText("openingManual")).toBeInTheDocument();
    expect(screen.queryByText("openingCarry")).not.toBeInTheDocument();
  });
});
