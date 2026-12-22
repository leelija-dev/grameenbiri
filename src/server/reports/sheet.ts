/**
 * Neutral report sheet types + shared presentation helpers.
 *
 * The fetchers in index.ts build a ReportSheet once; pdf.ts (pdfkit) and
 * excel.ts (ExcelJS) render it - fetch once, serialize twice.
 *
 * The presentation fields (headerRows / columnWidths / rowStyles /
 * StyledCell) are all OPTIONAL and only the PDF writer reads them, so every
 * existing report keeps working with plain scalar rows: rows stay Cell[][],
 * which is what the tests and the Excel writer index into.
 *
 * PALETTE: hex copies of the LIGHT-theme tokens in src/styles/tokens.css
 * (declared oklch there, converted to sRGB here because pdfkit paints in
 * rgb). PDFs always render light-mode, like a printed page.
 */

export type CellValue = string | number;
export type CellAlign = "left" | "center" | "right";

export type StyledCell = {
  v?: CellValue;
  /** Horizontal merge across columns (the PDF's header bands). */
  span?: number;
  align?: CellAlign;
  bold?: boolean;
  /** Hex fill for this one cell (e.g. the tinted DUE/ADV badge). */
  bg?: string;
  /** Hex text color. */
  color?: string;
};

export type Cell = CellValue | StyledCell;

export type RowStyle = {
  bg?: string;
  color?: string;
  bold?: boolean;
};

/** One table row. Plain cells; row-level styling lives in section.rowStyles. */
export type ReportRow = Cell[];

export type ReportSection = {
  heading?: string;
  columns: string[];
  /** Rich header rows for the PDF. Defaults to one row built from `columns`. */
  headerRows?: ReportRow[];
  /** Relative column widths for the PDF. Defaults to equal columns. */
  columnWidths?: number[];
  rows: ReportRow[];
  /** Per-row styling for the PDF, index-aligned with `rows`. */
  rowStyles?: (RowStyle | undefined)[];
};

export type ReportSheet = {
  title: string;
  meta: string[];
  sections: ReportSection[];
  totals?: string[];
  generatedAt: Date;
};

/** The cell's style object (a plain string/number cell has none). */
export function cellOf(cell: Cell): StyledCell {
  return typeof cell === "object" ? cell : {};
}

/** The cell's display value. */
export function cellValue(cell: Cell): CellValue {
  return typeof cell === "object" ? cell.v ?? "" : cell;
}

/** The row's style (rows without an entry in section.rowStyles are plain). */
export function rowStyleAt(section: ReportSection, index: number): RowStyle {
  return section.rowStyles?.[index] ?? {};
}

/** Light-theme token hexes (see file header). */
export const PALETTE = {
  primary: "#2563eb", // --color-primary
  primaryFg: "#ffffff", // --color-primary-foreground
  primaryTint: "#e9effd", // primary @10% over the card (bg-primary/10)
  headGrid: "#5182ef", // --color-primary-foreground @20% over primary
  muted: "#f4f4f5", // --color-muted
  muted50: "#fafafa", // muted @50% (bg-muted/50)
  mutedFg: "#6b6b74", // --color-muted-foreground
  border: "#e4e4e7", // --color-border
  text: "#18181b", // foreground-ish
  success: "#15703c", // --color-success
  successTint: "#dceae2", // success @15% (bg-success/15)
  destructive: "#b91c1c", // --color-destructive
  destructiveTint: "#f5dddd", // destructive @15% (bg-destructive/15)
} as const;
