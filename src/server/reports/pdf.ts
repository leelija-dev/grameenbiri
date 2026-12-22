import PDFDocument from "pdfkit";
import path from "node:path";

import {
  cellOf,
  cellValue,
  rowStyleAt,
  PALETTE,
  type Cell,
  type CellAlign,
  type CellValue,
  type ReportRow,
  type ReportSection,
  type ReportSheet,
  type RowStyle,
} from "./sheet";

/**
 * ReportSheet -> PDF buffer (pdfkit), A4 landscape, multipage.
 *
 * Fonts are bundled (src/server/reports/fonts, all SIL OFL) so the server
 * needs no system fonts and বাংলা never prints as blanks:
 *   NotoSansBengali-Regular - the default run: Bengali AND Latin.
 *   NotoSansBengali-Bold    - bold Bengali (that subset ships no Latin).
 *   NotoSans-Bold           - bold Latin.
 *   NotoSansSymbols         - glyphs neither Noto face carries, e.g. the
 *                             arrow (U+2192) that used to print as a box.
 * Every string is split into per-font runs; a single-run string wraps and
 * aligns like ordinary pdfkit text, multi-run strings (headings, meta, a
 * remark containing an arrow) are drawn run by run on one line.
 *
 * The table draws like the page it mirrors: a primary header band with
 * merged cells (section.headerRows), a full cell grid, tinted total/footer
 * rows (section.rowStyles) and per-cell badges (StyledCell bg/color).
 * Colors are the light-theme hexes in ./sheet (PALETTE): a PDF prints
 * light-mode, like paper.
 */

const FONT_DIR = path.join(process.cwd(), "src", "server", "reports", "fonts");
const FONT_REG = "bengali";
const FONT_BOLD_BN = "bengali-bold";
const FONT_BOLD_EN = "latin-bold";
const FONT_SYM = "symbols";

const PAGE_W = 841.89; // A4 landscape
const PAGE_H = 595.28;
const MARGIN = 36;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = PAGE_H - MARGIN - 14;

const PAD = 3; // cell padding, points
const ROW_MIN = 14; // minimum body row height
const HEAD_MIN = 16; // minimum header row height
const CELL_LINES = 4; // remarks wrap, but a note never eats the page

/** Latin-grouped, like formatNum(locale "en") on the page. */
const NUM = new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 });

/** Code points the bundled NotoSansSymbols covers (arrows U+2190..2199). */
const isSymbol = (cp: number) => cp >= 0x2190 && cp <= 0x2199;
const isBengali = (cp: number) => cp >= 0x0980 && cp <= 0x09ff;

/** Strings that are a number in disguise (right-aligned on the page). */
const NUMERIC = /^[-+]?\d[\d,]*(?:\.\d+)?%?$/;

function autoAlign(v: CellValue): CellAlign {
  if (typeof v === "number") return "right";
  const s = String(v);
  if (NUMERIC.test(s)) return "right";
  if (s.length > 0 && /^[^\p{L}\p{N}\s]$/u.test(s)) return "center"; // × etc.
  return "left";
}

type Run = { text: string; font: string };

/** Split text into runs of one font each (see the font table above). */
function runsFor(text: string, bold: boolean): Run[] {
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const font = isSymbol(cp)
      ? FONT_SYM
      : bold
        ? isBengali(cp)
          ? FONT_BOLD_BN
          : FONT_BOLD_EN
        : FONT_REG;
    if (cur && cur.font === font) cur.text += ch;
    else {
      cur = { text: ch, font };
      runs.push(cur);
    }
  }
  return runs;
}

/** The font that carries most of the string - used to measure wrapped text. */
function measureFont(text: string, bold: boolean): string {
  if (!bold) return FONT_REG;
  for (const ch of text) if (isBengali(ch.codePointAt(0) ?? 0)) return FONT_BOLD_BN;
  return FONT_BOLD_EN;
}

type TextOpts = {
  y: number;
  width: number;
  size: number;
  color: string;
  bold?: boolean;
  align?: CellAlign;
  /** Wrap cap in points; pdfkit ellipsizes anything past it. */
  height?: number;
  wrap?: boolean;
};

export async function renderPdf(sheet: ReportSheet): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      layout: "landscape",
      margin: MARGIN,
      info: { Title: sheet.title, Author: "Grameen Biri" },
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.registerFont(FONT_REG, path.join(FONT_DIR, "NotoSansBengali-Regular.ttf"));
    doc.registerFont(FONT_BOLD_BN, path.join(FONT_DIR, "NotoSansBengali-Bold.ttf"));
    doc.registerFont(FONT_BOLD_EN, path.join(FONT_DIR, "NotoSans-Bold.ttf"));
    doc.registerFont(FONT_SYM, path.join(FONT_DIR, "NotoSansSymbols-Regular.ttf"));
    doc.font(FONT_REG);
    doc.lineWidth(0.5);

    /**
     * pdfkit anchors text at the line-box top, and the baseline falls at
     * top + ascender - so every font would sit on its own baseline (the
     * symbols font's ascender is 1480 vs 1069: an arrow would hang ~6pt
     * below the words around it). Shift each run onto one shared grid.
     */
    const ascCache = new Map<string, number>();
    const ascenderOf = (font: string): number => {
      let a = ascCache.get(font);
      if (a === undefined) {
        doc.font(font);
        a = (doc as unknown as { _font?: { ascender?: number } })._font?.ascender ?? 0;
        ascCache.set(font, a);
      }
      return a;
    };
    const gridY = (y: number, size: number, font: string) =>
      y + ((ascenderOf(FONT_REG) - ascenderOf(font)) / 1000) * size;

    let y = MARGIN;

    const ensure = (h: number) => {
      if (y + h > BOTTOM) {
        doc.addPage();
        y = MARGIN;
      }
    };

    /** Draw text with font fallback; wraps (or ellipsizes at `height`). */
    const drawText = (text: string, x: number, opts: TextOpts) => {
      const runs = runsFor(text, opts.bold ?? false);
      if (runs.length === 0) return;
      if (runs.length === 1) {
        // yRun BEFORE the chain: gridY() switches fonts internally.
        const yRun = gridY(opts.y, opts.size, runs[0].font);
        doc
          .font(runs[0].font)
          .fontSize(opts.size)
          .fillColor(opts.color)
          .text(runs[0].text, x, yRun, {
            width: opts.width,
            align: opts.align ?? "left",
            height: opts.height,
            ellipsis: opts.height !== undefined,
            lineBreak: opts.wrap ?? true,
          });
        return;
      }
      // Multi-run: one line, aligned as a unit (headings/meta/remark + →).
      const widths = runs.map((r) => {
        doc.font(r.font).fontSize(opts.size);
        return doc.widthOfString(r.text);
      });
      const total = widths.reduce((a, b) => a + b, 0);
      let cx = x;
      if (opts.align === "center") cx = x + Math.max(0, (opts.width - total) / 2);
      else if (opts.align === "right") cx = x + Math.max(0, opts.width - total);
      for (let i = 0; i < runs.length && cx < x + opts.width; i++) {
        const yRun = gridY(opts.y, opts.size, runs[i].font);
        doc
          .font(runs[i].font)
          .fontSize(opts.size)
          .fillColor(opts.color)
          .text(runs[i].text, cx, yRun, { lineBreak: false });
        cx += widths[i];
      }
    };

    // Title + meta
    drawText(sheet.title, MARGIN, { y, width: CONTENT_W, size: 15, bold: true, color: PALETTE.text });
    y += 22;
    for (const line of sheet.meta) {
      ensure(12);
      drawText(line, MARGIN, { y, width: CONTENT_W, size: 8.5, color: PALETTE.mutedFg });
      y += 11;
    }
    y += 6;

    // Sections
    for (const section of sheet.sections) {
      renderSection(section);
      y += 8;
    }

    // Totals
    if (sheet.totals && sheet.totals.length > 0) {
      for (const line of sheet.totals) {
        ensure(14);
        drawText(line, MARGIN, { y, width: CONTENT_W, size: 9, bold: true, color: PALETTE.text });
        y += 13;
      }
    }

    function renderSection(section: ReportSection) {
      const colCount = section.columns.length;
      const headerRows: ReportRow[] = section.headerRows ?? [section.columns];

      // Column widths: relative weights (page-like) or equal columns.
      const weights = section.columnWidths ?? new Array(colCount).fill(1);
      const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
      const prefix = [0];
      for (let i = 0; i < colCount; i++) {
        prefix.push(prefix[i] + ((weights[i] ?? 1) / weightSum) * CONTENT_W);
      }
      const widthAt = (i: number, span: number) => prefix[i + span] - prefix[i];

      /** Walk a row honoring cell spans (clamped so they fit the columns). */
      const forEachCell = (row: ReportRow, fn: (cell: Cell, i: number, span: number) => void) => {
        for (let i = 0; i < colCount; ) {
          const cell: Cell = row[i] ?? "";
          const span = Math.max(1, Math.min(cellOf(cell).span ?? 1, colCount - i));
          fn(cell, i, span);
          i += span;
        }
      };

      const cellText = (cell: Cell) => {
        const v = cellValue(cell);
        return typeof v === "number" ? NUM.format(v) : v;
      };

      type RowOpts = { size: number; minH: number; header?: boolean };
      const rowHeight = (row: ReportRow, style: RowStyle, opts: RowOpts) => {
        let h = opts.minH;
        forEachCell(row, (cell, i, span) => {
          const text = cellText(cell);
          if (text === "") return;
          const meta = cellOf(cell);
          const bold = !!opts.header || !!style.bold || !!meta.bold;
          const w = widthAt(i, span) - PAD * 2;
          if (w <= 0) return;
          doc.font(measureFont(text, bold)).fontSize(opts.size);
          const natural = doc.heightOfString(text, { width: w, lineBreak: true }) + PAD * 2;
          h = Math.max(h, Math.min(natural, opts.size * 1.5 * CELL_LINES + PAD * 2));
        });
        return h;
      };

      const drawRow = (row: ReportRow, style: RowStyle, rowY: number, h: number, opts: RowOpts) => {
        const header = !!opts.header;
        const rowBg = header ? PALETTE.primary : style.bg;
        if (rowBg) doc.rect(MARGIN, rowY, CONTENT_W, h).fill(rowBg);
        const baseColor = header ? PALETTE.primaryFg : (style.color ?? PALETTE.text);
        forEachCell(row, (cell, i, span) => {
          const meta = cellOf(cell);
          const x = MARGIN + prefix[i]; // prefix is table-relative; the band sits at MARGIN
          const w = widthAt(i, span);
          if (!header && meta.bg) doc.rect(x, rowY, w, h).fill(meta.bg);
          doc
            .rect(x, rowY, w, h)
            .stroke(header ? PALETTE.headGrid : PALETTE.border);

          const text = cellText(cell);
          if (text === "") return;
          const align = meta.align ?? (header ? "center" : autoAlign(cellValue(cell)));
          drawText(text, x + PAD, {
            y: rowY + PAD,
            width: w - PAD * 2,
            // +1pt slack: pdfkit skips a line when height < line height,
            // and a styled cell's font may measure a hair taller.
            height: h - PAD * 2 + 1,
            size: opts.size,
            bold: header || !!style.bold || !!meta.bold,
            align,
            color: meta.color ?? baseColor,
          });
        });
      };

      const headOpts: RowOpts = { size: 8.5, minH: HEAD_MIN, header: true };
      const bodyOpts: RowOpts = { size: 8, minH: ROW_MIN };
      const headHeight = () =>
        headerRows.reduce((a, r) => a + rowHeight(r, {}, headOpts), 0);

      /** Paint the header band at `y`; returns its height. */
      const drawHeader = () => {
        const total = headHeight();
        let yy = y;
        for (const r of headerRows) {
          const h = rowHeight(r, {}, headOpts);
          drawRow(r, {}, yy, h, headOpts);
          yy += h;
        }
        return total;
      };

      // Section heading (the block header: Sl. 01 — name (week → week))
      const hh = headHeight();
      if (section.heading) {
        ensure(16 + hh + ROW_MIN);
        drawText(section.heading, MARGIN, {
          y,
          width: CONTENT_W,
          size: 11,
          bold: true,
          color: PALETTE.text,
        });
        y += 16;
      }

      ensure(hh + ROW_MIN);
      y += drawHeader();

      for (let idx = 0; idx < section.rows.length; idx++) {
        const row = section.rows[idx];
        const style = rowStyleAt(section, idx);
        const h = Math.min(rowHeight(row, style, bodyOpts), BOTTOM - MARGIN);
        if (y + h > BOTTOM) {
          // A broken table repeats its header on the new page, like the page.
          doc.addPage();
          y = MARGIN;
          y += drawHeader();
        }
        drawRow(row, style, y, h, bodyOpts);
        y += h;
      }
    }

    // Footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      drawText(
        `Grameen Biri · ${sheet.title} · generated ${sheet.generatedAt.toISOString().slice(0, 16).replace("T", " ")} · page ${i + 1}/${range.count}`,
        MARGIN,
        { y: PAGE_H - 24, width: CONTENT_W, size: 7, color: PALETTE.mutedFg, align: "center" },
      );
    }

    doc.end();
  });
}
