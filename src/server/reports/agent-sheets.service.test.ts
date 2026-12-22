import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  addRecordPayment,
  getRecordDetail,
  openWeekForAgent,
  saveDailyEntries,
} from "@/server/registers/records";
import { FIX, cleanFixtures, resetRecords, seedFixtures } from "../../../test/service-fixtures";

import { AgentReportError, agentSheetsToSheet, buildAgentReport } from "./agent-sheets";
import { cellOf, cellValue, PALETTE } from "./sheet";

/** The display value of a cell (footer rows carry styled cells). */
const val = (cell: unknown) => cellValue(cell as Parameters<typeof cellValue>[0]);
const rowVal = (row: unknown[], i: number) => val(row[i]);
const findRow = (rows: unknown[][], label: string, i = 0) =>
  rows.find((r) => val(r[i]) === label);

/**
 * Agent sheet report service tests: the /agent-report page and the Excel/PDF
 * export both render buildAgentReport(), so these tests pin the range rules
 * (clip days, opening carry-forward, payment placement) and prove the footer
 * is EXACTLY the register sheet's footer - the report can never disagree with
 * the workspace.
 *
 * Fixture weeks: record 1 = 2026-11-30..12-06, record 2 = 2026-12-07..12-13,
 * both for agent 1 (pay 0.21/biri).
 */

const admin = { userId: FIX.userId };

beforeAll(async () => {
  await seedFixtures();
  // The seed attaches no agent materials; the report needs a deterministic
  // two-column list (footerMaterials falls back to raws with a rate otherwise).
  await prisma.agentMaterial.deleteMany({ where: { agentId: FIX.agentId } });
  await prisma.agentMaterial.createMany({
    data: [
      { agentId: FIX.agentId, stockItemId: FIX.itemId },
      { agentId: FIX.agentId, stockItemId: FIX.itemId2 },
    ],
  });
});

beforeEach(async () => {
  await resetRecords();

  // Week 1: four entry days, movements across/outside the week, three
  // payments (before the week, inside it, after it).
  await saveDailyEntries(
    FIX.recordId,
    [
      { dateIso: "2026-11-30", net: 1000, scrap: 100 },
      { dateIso: "2026-12-01", net: 500, scrap: 50 },
      { dateIso: "2026-12-05", net: 200, scrap: 0 },
      { dateIso: "2026-12-06", net: 100, scrap: 0, note: "carry day" },
    ],
    admin,
  );
  await prisma.recordMovement.createMany({
    data: [
      {
        weeklyRecordId: FIX.recordId,
        kind: "opening",
        stockItemId: FIX.itemId,
        quantity: 5000,
        occurredAt: new Date("2026-11-30T10:00:00Z"),
        note: "carry-forward",
      },
      {
        weeklyRecordId: FIX.recordId,
        kind: "received",
        stockItemId: FIX.itemId,
        quantity: 3000,
        occurredAt: new Date("2026-12-01T10:00:00Z"),
      },
      {
        weeklyRecordId: FIX.recordId,
        kind: "received",
        stockItemId: FIX.itemId2,
        quantity: 700,
        occurredAt: new Date("2026-12-02T10:00:00Z"),
      },
      // Entered AFTER the week - folds into the opening row, never dropped.
      {
        weeklyRecordId: FIX.recordId,
        kind: "received",
        stockItemId: FIX.itemId,
        quantity: 1000,
        occurredAt: new Date("2026-12-20T10:00:00Z"),
      },
    ],
  });
  await addRecordPayment(
    FIX.recordId,
    { kind: "pre_adv", amount: 500, paidOnIso: "2026-11-28" },
    admin,
  );
  await addRecordPayment(
    FIX.recordId,
    { kind: "payment", amount: 300, paidOnIso: "2026-12-01" },
    admin,
  );
  await addRecordPayment(
    FIX.recordId,
    { kind: "advance", amount: 200, paidOnIso: "2026-12-12" },
    admin,
  );

  // Week 2: one day inside every range used below, one day only the full
  // range can see.
  await saveDailyEntries(
    FIX.recordId2,
    [
      { dateIso: "2026-12-07", net: 400, scrap: 40 },
      { dateIso: "2026-12-11", net: 999, scrap: 0 },
    ],
    admin,
  );
});

afterAll(async () => {
  // Leave the DB exactly as seedFixtures() found it: no agent materials.
  await prisma.agentMaterial.deleteMany({ where: { agentId: FIX.agentId } });
  await cleanFixtures();
});

const FULL = { agentId: FIX.agentId, from: "2026-11-30", to: "2026-12-13" };
const CLIPPED = { agentId: FIX.agentId, from: "2026-12-02", to: "2026-12-10" };

describe("buildAgentReport", () => {
  it("rejects a malformed or inverted range", async () => {
    await expect(
      buildAgentReport({ agentId: FIX.agentId, from: "soon", to: "2026-12-13" }),
    ).rejects.toMatchObject({ code: "bad_range" });
    await expect(
      buildAgentReport({ agentId: FIX.agentId, from: "2026-12-13", to: "2026-11-30" }),
    ).rejects.toMatchObject({ code: "bad_range" });
    expect(AgentReportError).toBeDefined();
  });

  it("rejects an unknown agent", async () => {
    await expect(
      buildAgentReport({ agentId: "ghost", from: "2026-11-30", to: "2026-12-13" }),
    ).rejects.toMatchObject({ code: "agent_not_found" });
  });

  it("returns one block per overlapping week, ascending, with the agent's columns", async () => {
    const r = await buildAgentReport(FULL);

    expect(r.agent).toMatchObject({ id: FIX.agentId, name: "Service Agent", payPerBiri: 0.21 });
    expect(r.materials.map((m) => m.code)).toEqual([FIX.itemCode, FIX.itemCode2]);
    expect(r.blocks.map((b) => b.weekStart)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(r.blocks.every((b) => !b.partial)).toBe(true);
  });

  it("keeps only days that carry data and sums exactly those rows", async () => {
    const r = await buildAgentReport(FULL);
    const b1 = r.blocks[0];

    // 12-02 has a movement but no entry; 12-03/12-04 have nothing - skipped,
    // like the spreadsheet.
    expect(b1.days.map((d) => d.iso)).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(b1.days[0]).toMatchObject({ label: "30-Nov-26", net: 1000, scrap: 100, total: 1100 });
    expect(b1.days[2]).toMatchObject({ net: null, scrap: null, total: null }); // movement-only
    expect(b1.days[4].note).toBe("carry day");
    expect(b1.totals).toEqual({ net: 1800, scrap: 150, total: 1950 });
  });

  it("clips days to the range, flags the week partial, and keeps the full-week footer", async () => {
    const r = await buildAgentReport(CLIPPED);
    expect(r.blocks).toHaveLength(2);

    const b1 = r.blocks[0];
    expect(b1.partial).toBe(true);
    expect(b1.days.map((d) => d.iso)).toEqual(["2026-12-02", "2026-12-05", "2026-12-06"]);
    expect(b1.totals).toEqual({ net: 300, scrap: 0, total: 300 });
    // The footer is the REGISTER'S full-week math (client decision) - the
    // partial badge on screen explains the difference.
    expect(Number(b1.footer.netTotal)).toBe(1800);

    const b2 = r.blocks[1];
    expect(b2.partial).toBe(true); // week ends 12-13, range ends 12-10
    expect(b2.days.map((d) => d.iso)).toEqual(["2026-12-07"]); // 12-11 clipped
  });

  it("puts the carry-forward and out-of-range movements on the opening row", async () => {
    const full = await buildAgentReport(FULL);
    // kind=opening always, plus the 12-20 entry which is outside the week.
    expect(full.blocks[0].openingMovements.map((m) => `${m.kind}:${m.qty}`)).toEqual([
      "opening:5000",
      "received:1000",
    ]);

    const clipped = await buildAgentReport({ ...FULL, from: "2026-12-02" });
    // 12-01's 3000 is now before the range start, so the opening row shows
    // what was carried INTO the filtered range (the client's Unit No. answer).
    expect(clipped.blocks[0].openingMovements.map((m) => m.qty)).toEqual([5000, 3000, 1000]);
  });

  it("places payments before the range, on their day, or after it", async () => {
    const full = await buildAgentReport(FULL);
    const b1 = full.blocks[0];
    expect(b1.openingPayments.map((p) => p.amount)).toEqual([500]); // 11-28 < week
    expect(
      b1.days.find((d) => d.iso === "2026-12-01")?.payments.map((p) => p.amount),
    ).toEqual([300]);
    expect(b1.trailingPayments.map((p) => `${p.label} ${p.amount}`)).toEqual(["12-Dec-26 200"]);

    const clipped = await buildAgentReport({ ...FULL, from: "2026-12-02" });
    expect(clipped.blocks[0].openingPayments.map((p) => p.amount)).toEqual([500, 300]);
  });

  it("matches the register sheet's footer exactly (and the spreadsheet formulas)", async () => {
    const r = await buildAgentReport(FULL);
    const detail = await getRecordDetail(FIX.recordId);

    // Byte-for-byte the same footer the agent workspace renders.
    expect(r.blocks[0].footer).toEqual(detail.footer);

    // Pinned formulas: prevDue is 0 (nothing precedes week 1), pay 0.21/biri.
    expect(r.blocks[0].footer).toMatchObject({
      netTotal: 1800,
      scrapTotal: 150,
      total: 1950,
      scrapPct: 7.6923, // 150 / 1950
      hapta: 378, // 1800 x 0.21
      totalPay: 1000, // 500 + 300 + 200
      due: 622, // 0 + 1000 - 378
    });
    expect(r.blocks[0].footer.materials).toEqual([
      // provided = opening(5000) + received(3000 + 1000); খরচ = 1950 x rate.
      { stockItemId: FIX.itemId, provided: 9000, expense: 858, balance: 8142, rateUsed: 0.44 },
      { stockItemId: FIX.itemId2, provided: 700, expense: 0, balance: 700, rateUsed: 0 },
    ]);
  });

  it("returns no blocks when the range misses every week", async () => {
    const r = await buildAgentReport({ agentId: FIX.agentId, from: "2026-01-01", to: "2026-01-31" });
    expect(r.blocks).toEqual([]);
  });
});

describe("agentSheetsToSheet (Excel/PDF export)", () => {
  it("lays every block out with column counts that never drift", async () => {
    const report = await buildAgentReport(FULL);
    const sheet = agentSheetsToSheet(report);

    expect(sheet.title).toContain("Service Agent");
    expect(sheet.meta.join(" ")).toContain("2026-11-30 → 2026-12-13");
    expect(sheet.sections).toHaveLength(2);
    expect(sheet.sections[0].heading).toContain("Sl. 1");
    expect(sheet.sections[0].heading).not.toContain("partial");

    // date + net/scrap/total + opening + materials + money + remarks
    const cols = 5 + report.materials.length + 2;
    for (const section of sheet.sections) {
      expect(section.columns).toHaveLength(cols);
      for (const row of section.rows) expect(row).toHaveLength(cols);
    }
  });

  it("emits opening / day / মোট / footer rows with the register's numbers", async () => {
    const report = await buildAgentReport(FULL);
    const rows = agentSheetsToSheet(report).sections[0].rows;

    // Opening row: "Opening" label, carry-forward + folded sums, Pre Adv.
    expect(rows[0]).toEqual([
      "",
      "",
      "",
      "",
      "Opening",
      6000, // 5000 carry + 1000 folded from 12-20
      "", // second material has no opening
      "Pre Adv 500",
      "", // the automatic "carry-forward" note is suppressed
    ]);

    // A plain day row (no movements, no payments, no note).
    expect(
      rows.find((r) => r[0] === "30-Nov-26"),
    ).toEqual(["30-Nov-26", 1000, 100, 1100, "", "", "", "", ""]);
    // The note-only day keeps its remark.
    expect(rows.find((r) => r[0] === "06-Dec-26")?.[8]).toBe("carry day");
    // Movement-only day: blank quantities, the movement in its column.
    expect(rows.find((r) => r[0] === "02-Dec-26")).toEqual([
      "02-Dec-26",
      "",
      "",
      "",
      "",
      "",
      700,
      "",
      "",
    ]);

    // মোট row: visible sums, provided per material, Total Pay.
    const total = findRow(rows, "মোট");
    expect(total).toEqual([
      "মোট",
      1800,
      150,
      1950,
      "×",
      9000,
      700,
      "Total Pay 1,000", // grouped like the page's Num
      "",
    ]);

    // Footer: ইজলা / ছাঁটি% / খরচ / money, then জের.
    const ijla = findRow(rows, "ইজলা");
    expect(rowVal(ijla ?? [], 1)).toBe(378);
    expect(ijla?.[3]).toBe("7.6923%");
    expect(ijla?.[4]).toBe("খরচ");
    expect(ijla?.slice(5, 7)).toEqual([858, 0]);
    const jor = rows.find((r) => r[4] === "জের");
    expect(jor?.slice(5, 7)).toEqual([8142, 700]);
  });

  it("labels a positive balance ADV. and a negative one DUE", async () => {
    // A third week whose হপ্তা outruns the carried balance -> negative DUE.
    const rec3 = await openWeekForAgent(
      { agentId: FIX.agentId, weekStartIso: "2026-12-14" },
      admin,
    );
    await saveDailyEntries(rec3.id, [{ dateIso: "2026-12-14", net: 5000, scrap: 0 }], admin);

    const report = await buildAgentReport({
      agentId: FIX.agentId,
      from: "2026-11-30",
      to: "2026-12-20",
    });
    const sheet = agentSheetsToSheet(report);
    const money = (i: number) => {
      const ijla = sheet.sections[i].rows.find((r) => val(r[0]) === "ইজলা");
      return String(rowVal(ijla ?? [], 7));
    };

    // Week 1: 1000 paid - 378 earned = +622 -> ADV.
    expect(money(0)).toBe("ADV.: 622");
    // Week 2: carries +622 live, earns 293.79 -> still +328.21 (weeks never
    // freeze, so week 1's DUE is inherited without any close).
    expect(money(1)).toBe("ADV.: 328.21");
    // Week 3: carries +328.21 but earns 5000 x 0.21 = 1050 -> DUE, red.
    expect(money(2)).toMatch(/^DUE: -/);
    const badge = (i: number) => {
      const ijla = sheet.sections[i].rows.find((r) => val(r[0]) === "ইজলা");
      return cellOf((ijla ?? [])[7] ?? "");
    };
    expect(badge(0).color).toBe(PALETTE.success); // green ADV.
    expect(badge(2).color).toBe(PALETTE.destructive); // red DUE
  });

  it("marks a clipped week's heading partial", async () => {
    const report = await buildAgentReport(CLIPPED);
    const sheet = agentSheetsToSheet(report);

    expect(sheet.sections[0].heading).toContain("partial");
    expect(sheet.meta.some((line) => line.startsWith("Partial week:"))).toBe(true);
  });

  it("adds the page's PDF styling: two-row header, tinted rows, widths", async () => {
    const report = await buildAgentReport(FULL);
    const sheet = agentSheetsToSheet(report);
    const s = sheet.sections[0];
    const cols = 5 + report.materials.length + 2;

    // Two header rows covering the body width: the agent's name merges
    // across net/scrap/total (one cell spans 3), labels sit in row 2.
    expect(s.headerRows).toHaveLength(2);
    expect(s.headerRows?.[0]).toHaveLength(cols - 2); // +2 columns from the span
    const name = s.headerRows?.[0]?.[1];
    expect(cellValue(name ?? "")).toBe("Name: Service Agent");
    expect(cellOf(name ?? "").span).toBe(3);
    expect(s.headerRows?.[1]?.slice(0, 4)).toEqual(["তারিখ", "নিট", "ছাঁট", "যোগ্য"]);
    expect(s.columnWidths).toHaveLength(cols);

    // Row styles: muted opening, bold মোট, primary-tinted footer rows.
    expect(s.rowStyles).toHaveLength(s.rows.length);
    expect(s.rowStyles?.[0]).toEqual({ bg: PALETTE.muted50 });
    const totalIdx = s.rows.findIndex((r) => val(r[0]) === "মোট");
    expect(s.rowStyles?.[totalIdx]).toEqual({ bg: PALETTE.muted, bold: true });
    const ijlaIdx = s.rows.findIndex((r) => val(r[0]) === "ইজলা");
    expect(s.rowStyles?.[ijlaIdx]).toEqual({ bg: PALETTE.primaryTint });
    expect(s.rowStyles?.[ijlaIdx + 1]).toEqual({ bg: PALETTE.primaryTint }); // জের

    // The money badge: green ADV. tint for this fixture week (+622).
    const badge = cellOf(s.rows[ijlaIdx][7] ?? "");
    expect(badge).toMatchObject({
      bg: PALETTE.successTint,
      color: PALETTE.success,
      bold: true,
    });
    expect(badge.v).toBe("ADV.: 622");
  });
});
