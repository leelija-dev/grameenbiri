import ExcelJS from "exceljs";

import { cellValue } from "./sheet";
import type { ReportSheet } from "./sheet";

/**
 * ReportSheet -> .xlsx buffer (ExcelJS). Unicode-safe: Bengali headings
 * render natively (the reason Excel is the primary format).
 * Presentation fields (headerRows / columnWidths / rowStyles / StyledCell)
 * are PDF-only - here every cell collapses to its plain value.
 */
export async function renderExcel(sheet: ReportSheet): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Grameen Biri";
  wb.created = sheet.generatedAt;
  const ws = wb.addWorksheet("Report", {
    pageSetup: { orientation: "landscape", fitToPage: true },
  });

  let row = 1;
  // Title
  const titleCell = ws.getCell(row, 1);
  titleCell.value = sheet.title;
  titleCell.font = { bold: true, size: 14 };
  row += 1;

  // Meta lines
  for (const line of sheet.meta) {
    ws.getCell(row, 1).value = line;
    ws.getCell(row, 1).font = { size: 9, color: { argb: "FF666666" } };
    row += 1;
  }
  row += 1;

  // Sections
  for (const section of sheet.sections) {
    if (section.heading) {
      const h = ws.getCell(row, 1);
      h.value = section.heading;
      h.font = { bold: true, size: 11 };
      row += 1;
    }

    const headerRow = ws.getRow(row);
    section.columns.forEach((col, i) => {
      const c = headerRow.getCell(i + 1);
      c.value = col;
      c.font = { bold: true };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEEEEE" } };
      c.border = { bottom: { style: "thin" } };
    });
    headerRow.commit();
    row += 1;

    for (const dataRow of section.rows) {
      const r = ws.getRow(row);
      dataRow.forEach((cell, i) => {
        r.getCell(i + 1).value = cellValue(cell);
      });
      r.commit();
      row += 1;
    }
    row += 1;
  }

  // Totals
  if (sheet.totals && sheet.totals.length > 0) {
    for (const line of sheet.totals) {
      const c = ws.getCell(row, 1);
      c.value = line;
      c.font = { bold: true };
      row += 1;
    }
  }

  // Reasonable column widths (auto-ish from content)
  const colCount = Math.max(1, ...sheet.sections.map((s) => s.columns.length));
  for (let i = 1; i <= colCount; i++) {
    let max = 8;
    ws.eachRow((r) => {
      const v = r.getCell(i).value;
      if (v !== null && v !== undefined) max = Math.max(max, String(v).length + 2);
    });
    ws.getColumn(i).width = Math.min(max, 40);
  }

  const data = await wb.xlsx.writeBuffer();
  return Buffer.from(data);
}
