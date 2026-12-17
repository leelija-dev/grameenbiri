import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  addRecordMovement,
  closeRecord,
  openWeekForAgent,
  saveDailyEntries,
  saveRecordFinal,
} from "@/server/registers/records";
import { REPORTS, getReport } from "@/server/reports";

import {
  FIX,
  UOM,
  cleanFixtures,
  cleanPayments,
  resetRecords,
  seedFixtures,
} from "../../../test/service-fixtures";

/**
 * Report fetchers (PLAN §5.7 / M9): every REPORTS entry turns database rows
 * into a neutral ReportSheet that the Excel and PDF writers render. These
 * tests pin the SHAPE of that sheet - columns, totals math, the footer
 * branches - because a wrong cell here is a wrong number in the client's
 * spreadsheet export.
 *
 * Data is created directly (prisma) where the row is plain bookkeeping, or
 * through the real services where the row must be consistent (closings,
 * settlements). Append-only tables (stock_movement, weekly_closing,
 * audit_log) are never cleaned - assertions find rows by unique markers
 * instead of counting.
 */

const admin = { userId: FIX.userId, canAssign: true };
/** Unique per run: append-only rows from an earlier run must not match. */
const RUN = Date.now().toString(36);
/** A fresh week for agent 2 (no earlier records -> no carry chain). */
const W4 = { start: "2026-12-21", end: "2026-12-27" };
/** Today, for windows over append-only rows that accumulate per run. */
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(seedFixtures);
beforeEach(resetRecords);
afterAll(async () => {
  // Recipes own batches (no cascade on the recipe relation): batches first.
  const recipes = await prisma.recipe.findMany({
    where: { code: "SVC-RCP-REPORT" },
    select: { id: true },
  });
  for (const r of recipes) {
    await prisma.productionBatch.deleteMany({ where: { recipeId: r.id } });
  }
  await prisma.recipe.deleteMany({ where: { code: "SVC-RCP-REPORT" } });
  // Packaging entries are disposable (the packaging suite wipes them all).
  await prisma.packagingEntry.deleteMany({});
  await cleanPayments();
  await prisma.stockBalance.updateMany({
    where: { stockItemId: { in: [FIX.itemId, FIX.itemId2] }, warehouseId: FIX.warehouseId },
    data: { quantity: 0 },
  });
  await cleanFixtures();
});

function report(key: string) {
  const def = getReport(key);
  if (!def) throw new Error(`missing report definition: ${key}`);
  return def;
}

describe("registry", () => {
  it("exposes every report with unique keys and both labels", () => {
    // 9 originals + agent_sheets (the /agent-report page's export).
    expect(REPORTS).toHaveLength(10);
    const keys = REPORTS.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of REPORTS) {
      expect(r.labelEn.length).toBeGreaterThan(0);
      expect(r.labelBn.length).toBeGreaterThan(0);
      expect(typeof r.fetch).toBe("function");
    }
  });

  it("getReport returns a definition or undefined", () => {
    expect(getReport("stock_ledger")?.key).toBe("stock_ledger");
    expect(getReport("no_such_report")).toBeUndefined();
  });
});

describe("stock_ledger", () => {
  const NOTE = `svc-ledger-${RUN}`;

  beforeAll(async () => {
    // Direct inserts: the report only READS movements, and movements are
    // append-only (cleaned by no one). occurredAt = now keeps them inside
    // today's window below.
    await prisma.stockMovement.create({
      data: {
        kind: "purchase",
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        quantity: 100,
        occurredAt: new Date(),
        enteredById: FIX.userId,
        note: NOTE,
      },
    });
    await prisma.stockMovement.create({
      data: {
        kind: "adjustment",
        stockItemId: FIX.itemId2,
        warehouseId: FIX.warehouseId,
        // Unique quantity: adjustments are append-only and other suites make
        // them too, so the row below is found by its value, not its kind.
        quantity: -1234.567,
        occurredAt: new Date(),
        // null enteredBy / note exercise the ?? "" branches.
        enteredById: null,
        note: null,
      },
    });
  });

  it("lists movements in the window with every column filled", async () => {
    const day = today();
    const sheet = await report("stock_ledger").fetch({ from: day, to: day });

    expect(sheet.title).toBe("Stock ledger");
    expect(sheet.meta[0]).toContain(`Period: ${day}`);
    expect(Number(sheet.meta[1].replace(/\D/g, ""))).toBeGreaterThanOrEqual(2);

    const mine = sheet.sections[0].rows.find((r) => r[7] === NOTE);
    expect(mine).toBeDefined();
    expect(mine![1]).toBe("purchase");
    expect(mine![2]).toBe(FIX.itemCode);
    expect(mine![3]).toBe(FIX.warehouseCode);
    expect(mine![5]).toBe("gram"); // uom code
    expect(mine![6]).toBe("Service Fixture"); // enteredBy.name

    // The row with no enteredBy and no note renders blanks, not "null".
    const blank = sheet.sections[0].rows.find(
      (r) => r[1] === "adjustment" && r[4] === -1234.567,
    );
    expect(blank).toBeDefined();
    expect(blank![6]).toBe("");
  });

  it("defaults to the last 30 days when no window is given", async () => {
    const sheet = await report("stock_ledger").fetch({});
    expect(sheet.meta[0]).toMatch(/Period: \d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}/);
    // Both of today's movements are inside the default window.
    expect(sheet.sections[0].rows.some((r) => r[7] === NOTE)).toBe(true);
  });
});

describe("stock_balances", () => {
  beforeAll(async () => {
    // A disposable low-stock item: seedFixtures removes SVC- strays, so this
    // cannot leak into another suite's material list.
    await prisma.stockItem.upsert({
      where: { id: "svc-low-item" },
      update: { reorderLevel: 500 },
      create: {
        id: "svc-low-item",
        code: "SVC-LOW-1",
        nameBn: "কম স্টক",
        nameEn: "Low Stock Probe",
        uomId: UOM.gram,
        kind: "raw",
        reorderLevel: 500,
      },
    });
  });

  it("flags rows at or below the reorder level as LOW", async () => {
    // Known balances regardless of what an earlier test in this file left.
    await prisma.stockBalance.updateMany({
      where: { stockItemId: { in: [FIX.itemId, FIX.itemId2] }, warehouseId: FIX.warehouseId },
      data: { quantity: 0 },
    });
    await prisma.stockBalance.upsert({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId },
      },
      update: { quantity: 600 },
      create: { stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId, quantity: 600 },
    });

    const sheet = await report("stock_balances").fetch({});

    expect(sheet.meta[0]).toBe("Items: 1 with stock"); // only item2 is non-zero
    const lowCount = Number(sheet.meta[1].replace(/\D/g, ""));
    expect(lowCount).toBeGreaterThanOrEqual(1);

    const low = sheet.sections[0].rows.find((r) => r[0] === "SVC-LOW-1");
    expect(low).toBeDefined();
    expect(low![4]).toBe("gram");
    expect(low![5]).toBe(500);
    expect(low![6]).toBe("LOW"); // quantity 0 <= reorder 500

    const ok = sheet.sections[0].rows.find((r) => r[0] === FIX.itemCode2);
    expect(ok).toBeDefined();
    expect(ok![6]).toBe(""); // above reorder (or no reorder set) -> blank
  });
});

describe("weekly_register", () => {
  it("renders an open record: entries, scrap%, and the unfinished footer", async () => {
    await saveDailyEntries(FIX.recordId, [{ dateIso: "2026-12-01", net: 1000, scrap: 100 }], admin);

    const sheet = await report("weekly_register").fetch({ recordId: FIX.recordId });

    expect(sheet.title).toContain("Register 1"); // fixture recordCode
    expect(sheet.title).toContain("Service Agent");
    // meta[0] used to be the book line; with books gone it is the agent.
    expect(sheet.meta[0]).toContain("Agent: Service Agent");
    expect(sheet.meta[2]).toContain("Status: open");
    expect(sheet.meta[2]).not.toContain("final");

    const daily = sheet.sections.find((s) => s.heading === "Daily entries")!;
    expect(daily.columns).toEqual(["Date", "Net", "Scrap", "Total"]);
    expect(daily.rows).toEqual([["2026-12-01", 1000, 100, 1100]]);

    // Never closed -> no RecordMaterial rows yet.
    const materials = sheet.sections.find((s) => s.heading === "Materials")!;
    expect(materials.rows).toEqual([]);

    expect(sheet.totals![0]).toContain("Net: 1000");
    expect(sheet.totals![0]).toContain("Scrap: 100");
    expect(sheet.totals![0]).toContain("Scrap%: 9.09%"); // 100 / 1100
    expect(sheet.totals![1]).toBe("(week not closed - footer incomplete)");
  });

  it("renders 0% when the week has no entries at all", async () => {
    const sheet = await report("weekly_register").fetch({ recordId: FIX.recordId });
    expect(sheet.totals![0]).toContain("Scrap%: 0%"); // net + scrap == 0 branch
    expect(sheet.sections.find((s) => s.heading === "Daily entries")!.rows).toEqual([]);
  });

  it("renders a closed record: snapshot footer and material rows", async () => {
    await saveDailyEntries(FIX.recordId2, [{ dateIso: FIX.week2Start, net: 1000, scrap: 100 }], admin);
    await saveRecordFinal(FIX.recordId2, admin);
    await closeRecord(FIX.recordId2, admin);

    const sheet = await report("weekly_register").fetch({ recordId: FIX.recordId2 });

    expect(sheet.meta[2]).toContain("Status: closed / final");

    const materials = sheet.sections.find((s) => s.heading === "Materials")!;
    expect(materials.columns).toEqual(["Material", "Provided", "Expense (খরচ)", "Balance (জের)"]);
    expect(materials.rows).toHaveLength(1);
    expect(materials.rows[0][0]).toBe(FIX.itemCode); // only rate-carrying raw
    expect(materials.rows[0][1]).toBe(0); // no record movements -> nothing provided

    expect(sheet.totals![1]).toContain("হপ্তা:");
    expect(sheet.totals![1]).toContain("DUE:");
    expect(sheet.totals![0]).toContain("Scrap%: 9.09%");
  });

  it("throws record_not_found for an unknown record", async () => {
    await expect(
      report("weekly_register").fetch({ recordId: `ghost-${RUN}` }),
    ).rejects.toThrow("record_not_found");
  });
});

describe("scrap_analysis", () => {
  it("computes scrap% per week and '—' for an empty week", async () => {
    await saveDailyEntries(FIX.recordId, [{ dateIso: "2026-12-01", net: 1000, scrap: 100 }], admin);
    // recordId2 stays entry-less in this window -> the zero-total branch.

    const sheet = await report("scrap_analysis").fetch({
      from: "2026-11-01",
      to: "2026-12-13",
    });

    expect(sheet.title).toBe("Scrap % analysis");
    expect(sheet.sections[0].columns).toEqual(["Agent", "Week", "Net", "Scrap", "Scrap %"]);
    expect(Number(sheet.meta[1].replace(/\D/g, ""))).toBeGreaterThanOrEqual(2);

    const withEntries = sheet.sections[0].rows.find((r) => r[1] === FIX.weekStart);
    expect(withEntries).toBeDefined();
    expect(withEntries!.slice(2)).toEqual([1000, 100, "9.09%"]);

    const empty = sheet.sections[0].rows.find((r) => r[1] === FIX.week2Start);
    expect(empty).toBeDefined();
    expect(empty!.slice(2)).toEqual([0, 0, "—"]); // total == 0 branch
  });
});

describe("agent_statement", () => {
  beforeAll(async () => {
    await prisma.agentDispatch.create({
      data: {
        agentId: FIX.agentId2,
        status: "open",
        items: { create: { stockItemId: FIX.itemId, qtySent: 500 } },
      },
    });
  });

  it("combines the settlement estimate with the dispatch ledger", async () => {
    const record = await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: W4.start },
      admin,
    );
    await saveDailyEntries(record.id, [{ dateIso: W4.start, net: 1000, scrap: 100 }], admin);
    // 2000 g provided at 0.44 g/biri -> expected 4545.455 biri.
    await addRecordMovement(
      record.id,
      { kind: "opening", stockItemId: FIX.itemId, qty: 2000 },
      admin,
    );
    await saveRecordFinal(record.id, admin);
    await closeRecord(record.id, admin);

    const sheet = await report("agent_statement").fetch({
      agentId: FIX.agentId2,
      weekStart: W4.start,
    });

    expect(sheet.title).toContain("Agent statement");
    expect(sheet.title).toContain("Service Agent 2");
    expect(sheet.meta[0]).toBe(`Week: ${W4.start} → ${W4.end}`);
    expect(sheet.meta[1]).toBe("Pay per biri: 0.18");

    const estimate = sheet.sections.find((s) => s.heading === "Estimate (limiting material)")!;
    expect(estimate.columns).toEqual(["Material", "Provided", "Rate/biri", "Estimate"]);
    expect(estimate.rows).toHaveLength(1);
    expect(estimate.rows[0][0]).toBe(FIX.itemCode);
    expect(estimate.rows[0][1]).toBe(2000);
    expect(estimate.rows[0][2]).toBe(0.44);
    expect(Number(estimate.rows[0][3])).toBeCloseTo(4545.455, 2);

    const dispatches = sheet.sections.find((s) => s.heading === "Dispatches")!;
    expect(dispatches.rows).toHaveLength(1);
    expect(dispatches.rows[0][1]).toBe("open");
    expect(dispatches.rows[0][2]).toBe(FIX.itemCode);
    expect(dispatches.rows[0].slice(3)).toEqual([500, 0]);

    expect(sheet.totals![0]).toContain("Actual (standard): 1000");
    expect(sheet.totals![1]).toContain("Carried shortfall: 0"); // agent 2 has no earlier week
    expect(sheet.totals![1]).toContain("Shortfall:");
    expect(sheet.totals![1]).toContain("Excess:");
    expect(sheet.totals![2]).toContain("হপ্তা:");
    expect(sheet.totals![2]).toContain("Register DUE:");
  });
});

describe("packaging_summary", () => {
  beforeEach(async () => {
    // Disposable table (no append-only trigger): start from a clean window.
    await prisma.packagingEntry.deleteMany({});
  });

  it("lists days and sums the brand columns into totals", async () => {
    await prisma.packagingEntry.createMany({
      data: [
        {
          entryDate: new Date("2026-12-01"),
          bindu: 10, gram: 20, filter: 5, other: 5,
          totalPic: 40, bag: 2, work: 100, payAmount: 80, balance: 20,
        },
        {
          entryDate: new Date("2026-12-02"),
          bindu: 1, gram: 2, filter: 3, other: 4,
          totalPic: 10, bag: 1, work: 50, payAmount: 40, balance: 10,
        },
      ],
    });

    const sheet = await report("packaging_summary").fetch({
      from: "2026-12-01",
      to: "2026-12-03",
    });

    expect(sheet.meta[1]).toBe("Days: 2");
    expect(sheet.sections[0].rows).toHaveLength(2);
    expect(sheet.sections[0].rows[0]).toEqual([
      "2026-12-01", 10, 20, 5, 5, 40, 2, 100, 80, 20,
    ]);

    expect(sheet.totals![0]).toContain("Bindu: 11");
    expect(sheet.totals![0]).toContain("Gram: 22");
    expect(sheet.totals![0]).toContain("Filter: 8");
    expect(sheet.totals![0]).toContain("Other: 9");
    expect(sheet.totals![1]).toContain("Total Pic: 50");
    expect(sheet.totals![1]).toContain("Work: 150");
    expect(sheet.totals![1]).toContain("Pay: 120");
  });
});

describe("payment_ledger", () => {
  beforeEach(async () => {
    await cleanPayments();
    // Window-scoped wipe: another suite's payments outside the window stay.
    await prisma.paymentRecord.deleteMany({
      where: { paidOn: { gte: new Date("2026-12-01"), lte: new Date("2026-12-03") } },
    });
  });

  it("lists payments and groups totals by kind", async () => {
    await prisma.paymentRecord.createMany({
      data: [
        {
          partyType: "agent", partyId: FIX.agentId, kind: "advance",
          amount: 100, paidOn: new Date("2026-12-01"), method: "cash",
          recordedById: FIX.userId,
        },
        {
          partyType: "agent", partyId: FIX.agentId, kind: "payment",
          amount: 50, paidOn: new Date("2026-12-02"), method: "cash",
          recordedById: FIX.userId,
        },
      ],
    });

    const sheet = await report("payment_ledger").fetch({
      from: "2026-12-01",
      to: "2026-12-03",
    });

    expect(sheet.meta[1]).toBe("Rows: 2");
    expect(sheet.sections[0].rows).toHaveLength(2);
    expect(sheet.sections[0].rows[0]).toEqual([
      "2026-12-01", "agent", FIX.agentId, "advance", 100, "cash", "Service Fixture", "",
    ]);

    // Insertion order follows paidOn asc -> deterministic.
    expect(sheet.totals).toEqual(["advance: 100", "payment: 50"]);
  });
});

describe("production_batches", () => {
  beforeAll(async () => {
    await prisma.productionBatch.deleteMany({ where: { recipe: { code: "SVC-RCP-REPORT" } } });
    await prisma.recipe.deleteMany({ where: { code: "SVC-RCP-REPORT" } });
    const recipe = await prisma.recipe.create({
      data: {
        code: "SVC-RCP-REPORT",
        nameBn: "রিপোর্ট রেসিপি",
        nameEn: "Report Probe Recipe",
        status: "active",
        outputStockItemId: FIX.itemId,
      },
    });
    await prisma.productionBatch.createMany({
      data: [
        {
          recipeId: recipe.id, warehouseId: FIX.warehouseId, batchNo: "SVC-BATCH-A",
          inputQty: 100, outputQty: 90, lossQty: 10,
        },
        {
          recipeId: recipe.id, warehouseId: FIX.warehouseId, batchNo: "SVC-BATCH-B",
          inputQty: 0, outputQty: 0, lossQty: 0,
        },
      ],
    });
  });

  it("lists batches with yield % and the zero-input dash branch", async () => {
    const sheet = await report("production_batches").fetch({});
    expect(Number(sheet.meta[0].replace(/\D/g, ""))).toBeGreaterThanOrEqual(2);

    const withYield = sheet.sections[0].rows.find((r) => r[0] === "SVC-BATCH-A");
    expect(withYield).toBeDefined();
    expect(withYield![1]).toBe("SVC-RCP-REPORT");
    expect(withYield![2]).toBe(FIX.warehouseCode);
    expect(withYield!.slice(3, 6)).toEqual([100, 90, 10]);
    expect(withYield![6]).toBe("90.0%"); // 90 / 100

    const zero = sheet.sections[0].rows.find((r) => r[0] === "SVC-BATCH-B");
    expect(zero).toBeDefined();
    expect(zero![6]).toBe("—"); // input == 0 branch
  });
});

describe("audit_trail", () => {
  it("lists rows newest-first, showing 'system' when no account is linked", async () => {
    const day = today();
    await prisma.auditLog.createMany({
      data: [
        { action: "svc_report_probe", entity: "svc", createdAt: new Date() },
        {
          action: "svc_report_probe", entity: "svc", accountId: FIX.userId,
          ip: "10.0.0.9", createdAt: new Date(),
        },
      ],
    });

    const sheet = await report("audit_trail").fetch({ from: day, to: day });
    expect(sheet.meta[1]).toContain("(max 500)");

    const probes = sheet.sections[0].rows.filter((r) => r[2] === "svc_report_probe");
    expect(probes.length).toBeGreaterThanOrEqual(2);

    const system = probes.find((r) => r[1] === "system");
    expect(system).toBeDefined();
    expect(system![4]).toBe(""); // null ip renders blank

    const named = probes.find((r) => r[1] === "Service Fixture");
    expect(named).toBeDefined();
    expect(named![3]).toBe("svc");
    expect(named![4]).toBe("10.0.0.9");
  });
});
