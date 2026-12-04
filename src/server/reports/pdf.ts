import PDFDocument from "pdfkit";
import path from "node:path";

import type { ReportSheet } from "./index";

/**
 * ReportSheet -> PDF buffer (pdfkit), A4 landscape, multipage.
 * Noto Sans Bengali (SIL OFL) is bundled so বাংলা headings/totals render -
 * without an embedded Unicode font pdfkit prints Bengali as blanks.
 */

const FONT = path.join(process.cwd(), "src", "server", "reports", "fonts", "NotoSansBengali-Regular.ttf");

const PAGE_W = 841.89; // A4 landscape
const PAGE_H = 595.28;
const MARGIN = 36;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = PAGE_H - MARGIN - 14;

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

    doc.registerFont("noto", FONT);
    doc.font("noto");

    let y = MARGIN;

    const ensure = (h: number) => {
      if (y + h > BOTTOM) {
        doc.addPage();
        y = MARGIN;
      }
    };

    // Title + meta
    doc.fontSize(15).text(sheet.title, MARGIN, y, { width: CONTENT_W });
    y += 22;
    doc.fontSize(8.5).fillColor("#555555");
    for (const line of sheet.meta) {
      ensure(12);
      doc.text(line, MARGIN, y, { width: CONTENT_W });
      y += 11;
    }
    doc.fillColor("#000000");
    y += 6;

    // Sections
    for (const section of sheet.sections) {
      ensure(40);
      if (section.heading) {
        doc.fontSize(11).text(section.heading, MARGIN, y, { width: CONTENT_W });
        y += 16;
      }

      const cols = section.columns;
      const colCount = cols.length;
      const colW = CONTENT_W / colCount;

      const drawHeader = () => {
        ensure(18);
        doc.fontSize(8.5).fillColor("#333333");
        cols.forEach((c, i) => {
          doc.text(String(c), MARGIN + i * colW + 2, y, { width: colW - 4, ellipsis: true, lineBreak: false });
        });
        doc.fillColor("#000000");
        y += 4;
        doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y).strokeColor("#999999").stroke();
        y += 6;
      };

      drawHeader();

      for (const row of section.rows) {
        ensure(14);
        doc.fontSize(8);
        row.forEach((cell, i) => {
          doc.text(String(cell ?? ""), MARGIN + i * colW + 2, y, {
            width: colW - 4,
            ellipsis: true,
            lineBreak: false,
          });
        });
        y += 12;
        ensure(14);
        doc.moveTo(MARGIN, y - 3).lineTo(PAGE_W - MARGIN, y - 3).strokeColor("#DDDDDD").stroke();
      }
      y += 8;
    }

    // Totals
    if (sheet.totals && sheet.totals.length > 0) {
      doc.fontSize(9).fillColor("#000000");
      for (const line of sheet.totals) {
        ensure(14);
        doc.text(line, MARGIN, y, { width: CONTENT_W });
        y += 13;
      }
    }

    // Footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fontSize(7).fillColor("#888888");
      doc.text(
        `Grameen Biri · ${sheet.title} · generated ${sheet.generatedAt.toISOString().slice(0, 16).replace("T", " ")} · page ${i + 1}/${range.count}`,
        MARGIN,
        PAGE_H - 24,
        { width: CONTENT_W, align: "center" },
      );
    }

    doc.end();
  });
}
