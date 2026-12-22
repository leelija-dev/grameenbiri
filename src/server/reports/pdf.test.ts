import { describe, expect, it } from "vitest";

import { renderPdf } from "./pdf";
import { PALETTE, type ReportSheet } from "./sheet";

/**
 * PDF writer smoke tests (no database): every ReportSheet shape must reach
 * the page - the legacy plain sheets of the other nine reports, and the
 * styled agent sheet (merged header band, tinted rows, DUE/ADV badge,
 * Bengali + the arrow that used to print as a box).
 */

const generatedAt = new Date("2026-12-21T00:00:00.000Z");

function plainSheet(): ReportSheet {
  return {
    title: "Stock ledger",
    meta: ["Period: 2026-12-01 → 2026-12-21", "Rows: 3"],
    sections: [
      {
        columns: ["Date", "Type", "Item", "Qty"],
        rows: [
          ["2026-12-01", "in", "SVC-RAW-1", 1000],
          ["2026-12-02", "out", "SVC-RAW-1", -250],
        ],
      },
    ],
    totals: ["Total: 750"],
    generatedAt,
  };
}

function styledSheet(): ReportSheet {
  return {
    title: "রেজিস্টার শিট — Rahim Uddin (2026-12-21 → 2026-12-27)",
    meta: ["Agent: Rahim Uddin (AG-01)", "Period: 2026-12-21 → 2026-12-27"],
    sections: [
      {
        heading: "Sl. 01 — Rahim Uddin (2026-12-21 → 2026-12-27)",
        columns: ["তারিখ", "নিট", "ছাঁট", "যোগ্য", "", "Raw Tobacco (g)", "টাকা", "মন্তব্য"],
        headerRows: [
          ["", { v: "Name: Rahim Uddin", span: 3 }, "", "Raw Tobacco (g)", "টাকা", "মন্তব্য"],
          ["তারিখ", "নিট", "ছাঁট", "যোগ্য", "", "", "", ""],
        ],
        columnWidths: [1.05, 0.95, 0.95, 1.05, 0.7, 1.45, 1.6, 2.4],
        rows: [
          ["", "", "", "", "Opening", -2166, "", "carry note"],
          ["21-Dec-26", 1000, 100, 1100, "", "", "", "a remark with an arrow → here"],
          ["মোট", 1000, 100, 1100, "×", -2166, "Total Pay 1,000", ""],
          [
            { v: "ইজলা", bold: true },
            { v: 210, bold: true },
            "ছাঁটি %",
            "9.09%",
            "খরচ",
            950,
            { v: "ADV.: 18,320", bg: PALETTE.successTint, color: PALETTE.success, bold: true },
            "",
          ],
          ["", "", "", "", "জের", -3116, "", ""],
        ],
        rowStyles: [
          { bg: PALETTE.muted50 },
          undefined,
          { bg: PALETTE.muted, bold: true },
          { bg: PALETTE.primaryTint },
          { bg: PALETTE.primaryTint },
        ],
      },
    ],
    generatedAt,
  };
}

const magic = (b: Buffer) => b.subarray(0, 5).toString();

describe("renderPdf", () => {
  it("renders a legacy plain sheet (no styling fields)", async () => {
    const buf = await renderPdf(plainSheet());
    expect(magic(buf)).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
  });

  it("renders the styled sheet: header band, spans, badge, Bengali, →", async () => {
    const buf = await renderPdf(styledSheet());
    expect(magic(buf)).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1000);
  });

  it("paginates a long table without losing the buffer", async () => {
    const sheet = plainSheet();
    sheet.sections[0].rows = Array.from({ length: 400 }, (_, i) => [
      `2026-12-${String((i % 28) + 1).padStart(2, "0")}`,
      i % 2 ? "out" : "in",
      `ITEM-${i}`,
      i,
    ]);
    const buf = await renderPdf(sheet);
    expect(magic(buf)).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(10_000);
  });
});
