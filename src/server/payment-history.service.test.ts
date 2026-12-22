import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  PAYMENT_CATEGORIES,
  listPaymentHistory,
  paymentHistoryTotals,
} from "@/server/payment-history";
import { createMiscPayment, createPayment } from "@/server/payments";
import { createPurchaseReceipt, returnPurchaseLines } from "@/server/stock/purchases";

import { FIX, UOM, cleanPayments, seedFixtures } from "../../test/service-fixtures";

/**
 * Payment-history service tests: the read-time union behind the Payments
 * page. Every fixture is dated 2030 so the assertions can window on a year
 * no other suite writes to - stock movements are append-only and receipts of
 * other suites may still be lying around when this file runs.
 *
 * The invariants worth a real database:
 *  - one normalized row per source, amounts derived from the ledger
 *    (header total, priced lines, proportional return value);
 *  - category / type / date / search filters apply BEFORE the merge;
 *  - totals respect every filter but the category itself.
 */

const WIN = { from: new Date("2030-01-01"), to: new Date("2030-12-31") };
const ALL = { ...WIN, take: 100 };

beforeAll(seedFixtures);

beforeEach(async () => {
  // Receipts are deletable (movements are not); a stale return whose receipt
  // is gone drops out of the union on its own.
  await prisma.purchaseReceipt.deleteMany({});
  await prisma.packagingEntry.deleteMany({ where: { id: { startsWith: "svc-hist-" } } });
  await prisma.recordPayment.deleteMany({ where: { id: { startsWith: "svc-hist-" } } });
  await cleanPayments();
});

/** The five categories, created once and reused by the filter tests. */
async function seedWorld(): Promise<void> {
  await createPurchaseReceipt({
    supplier: "Hist Supplier",
    receiptDateIso: "2030-01-10",
    totalAmount: 1000,
    items: [
      {
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        lines: [{ uomId: UOM.gram, qty: 100 }],
        lineAmount: 900,
      },
    ],
    enteredById: FIX.userId,
  });

  // A receipt with no money at all must NOT become a payment row.
  await createPurchaseReceipt({
    supplier: "No Price Supplier",
    receiptDateIso: "2030-01-11",
    totalAmount: null,
    items: [
      {
        stockItemId: FIX.itemId2,
        warehouseId: FIX.warehouseId,
        lines: [{ uomId: UOM.gram, qty: 50 }],
      },
    ],
    enteredById: FIX.userId,
  });

  const priced = await prisma.purchaseReceipt.findFirstOrThrow({
    where: { supplier: "Hist Supplier" },
    select: { id: true },
  });
  // 40 of 100g returned: 900 x 0.4 = 360, scaled to the header total
  // (1000 / 900) -> 400.
  await returnPurchaseLines({
    receiptId: priced.id,
    lines: [{ stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, uomId: UOM.gram, qty: 40 }],
    enteredById: FIX.userId,
    occurredAt: new Date("2030-01-15"),
  });

  await prisma.recordPayment.create({
    data: {
      id: "svc-hist-rp-1",
      weeklyRecordId: FIX.recordId,
      kind: "payment",
      amount: 500,
      paidOn: new Date("2030-01-20"),
      recordedById: FIX.userId,
    },
  });

  await prisma.packagingEntry.create({
    data: {
      id: "svc-hist-pk-1",
      packagingAgentId: FIX.packagingAgentId,
      entryDate: new Date("2030-01-21"),
      totalPic: 10,
      payDate: new Date("2030-01-22"),
      payAmount: 300,
    },
  });
  // payAmount 0 = not paid yet -> never a payment row.
  await prisma.packagingEntry.create({
    data: {
      id: "svc-hist-pk-2",
      packagingAgentId: FIX.packagingAgentId,
      entryDate: new Date("2030-01-24"),
      totalPic: 5,
      payAmount: 0,
    },
  });

  await createMiscPayment({
    payee: "Hist Misc",
    amount: 50,
    paidOnIso: "2030-01-23",
    method: "cash",
    actorId: FIX.userId,
  });

  // Legacy party row written by the old generic modal: shows up as
  // miscellaneous (per the union's mapping) with the agent's name resolved.
  await createPayment({
    partyType: "agent",
    partyId: FIX.agentId,
    kind: "advance",
    amount: 250,
    paidOnIso: "2030-01-05",
    method: "bKash",
    actorId: FIX.userId,
  });
}

describe("listPaymentHistory union", () => {
  it("returns one row per source, newest first, with derived amounts", async () => {
    await seedWorld();

    const { rows, total } = await listPaymentHistory(ALL);
    expect(total).toBe(6); // 5 sources + the legacy misc row

    expect(rows.map((r) => r.category)).toEqual([
      "miscellaneous", // 01-23 payee row
      "packaging_agent", // 01-22
      "biri_agent", // 01-20
      "return", // 01-15
      "raw_purchase", // 01-10
      "miscellaneous", // 01-05 legacy party row
    ]);

    const byCat = (cat: string, i = 0) => rows.filter((r) => r.category === cat)[i];
    expect(byCat("raw_purchase").amount).toBe(1000); // header total
    expect(byCat("return").amount).toBeCloseTo(400, 5); // priced + scaled
    expect(byCat("biri_agent")).toMatchObject({
      amount: 500,
      party: "Service Agent",
      kind: "payment",
      href: `/agents/${FIX.agentId}`,
    });
    expect(byCat("packaging_agent")).toMatchObject({
      amount: 300,
      date: new Date("2030-01-22"),
      // Entries are agent-wise: the row links to THAT agent's register tab.
      href: `/packaging-agents/${FIX.packagingAgentId}?tab=entries`,
    });
    expect(byCat("miscellaneous", 0)).toMatchObject({
      amount: 50,
      party: "Hist Misc",
      kind: "misc",
      method: "cash",
    });
    expect(byCat("miscellaneous", 1)).toMatchObject({
      amount: 250,
      party: "Service Agent",
      kind: "advance",
      method: "bKash",
    });
  });

  it("keeps a receipt with no money out of the history", async () => {
    await seedWorld();
    const { rows } = await listPaymentHistory({ ...ALL, category: "raw_purchase" });
    expect(rows).toHaveLength(1);
    expect(rows[0].party).toBe("Hist Supplier");
  });

  it("pages the merged list without losing the total", async () => {
    await seedWorld();
    const first = await listPaymentHistory({ ...ALL, take: 2, skip: 0 });
    const second = await listPaymentHistory({ ...ALL, take: 2, skip: 2 });
    expect(first.total).toBe(6);
    expect(first.rows).toHaveLength(2);
    expect(second.rows).toHaveLength(2);
    expect(first.rows[0].id).not.toBe(second.rows[0].id);
  });
});

describe("payment-history filters", () => {
  it("category selects one source", async () => {
    await seedWorld();
    const { rows, total } = await listPaymentHistory({ ...ALL, category: "biri_agent" });
    expect(total).toBe(1);
    expect(rows[0].category).toBe("biri_agent");
  });

  it("type narrows to the counterparty kinds", async () => {
    await seedWorld();

    const supplier = await listPaymentHistory({ ...ALL, type: "supplier" });
    expect(supplier.rows.map((r) => r.category)).toEqual(["return", "raw_purchase"]);

    // payee = the misc modal's rows only (not legacy party rows).
    const payee = await listPaymentHistory({ ...ALL, type: "payee" });
    expect(payee.rows).toHaveLength(1);
    expect(payee.rows[0].party).toBe("Hist Misc");

    // agent = every payment to an agent: register payments PLUS the legacy
    // agent PaymentRecord row (which the union files under miscellaneous).
    const agent = await listPaymentHistory({ ...ALL, type: "agent" });
    expect(agent.rows.map((r) => r.category)).toEqual(["biri_agent", "miscellaneous"]);

    expect((await listPaymentHistory({ ...ALL, type: "packaging" })).total).toBe(1);
    expect((await listPaymentHistory({ ...ALL, type: "staff" })).total).toBe(0);
  });

  it("date range filters every source on its own date field", async () => {
    await seedWorld();
    const { rows } = await listPaymentHistory({
      ...ALL,
      from: new Date("2030-01-21"),
      to: new Date("2030-01-23"),
    });
    expect(rows.map((r) => r.category)).toEqual(["miscellaneous", "packaging_agent"]);
  });

  it("search matches suppliers, payees and notes across sources", async () => {
    await seedWorld();

    const supplier = await listPaymentHistory({ ...ALL, q: "Hist Supplier" });
    expect(supplier.rows.map((r) => r.category)).toEqual(["return", "raw_purchase"]);

    const misc = await listPaymentHistory({ ...ALL, q: "Hist Misc" });
    expect(misc.rows).toHaveLength(1);
    expect(misc.rows[0].category).toBe("miscellaneous");

    expect((await listPaymentHistory({ ...ALL, q: "nothing-matches" })).total).toBe(0);
  });
});

describe("paymentHistoryTotals", () => {
  it("sums each category, respecting every filter but the category", async () => {
    await seedWorld();
    const totals = await paymentHistoryTotals(WIN);
    const byCat = Object.fromEntries(totals.map((t) => [t.category, t]));

    expect(byCat.raw_purchase).toEqual({ category: "raw_purchase", total: 1000, count: 1 });
    expect(byCat.return.total).toBeCloseTo(400, 5);
    expect(byCat.return.count).toBe(1);
    expect(byCat.biri_agent).toEqual({ category: "biri_agent", total: 500, count: 1 });
    expect(byCat.packaging_agent).toEqual({ category: "packaging_agent", total: 300, count: 1 });
    // payee row (50) + legacy party row (250).
    expect(byCat.miscellaneous).toEqual({ category: "miscellaneous", total: 300, count: 2 });
    expect(totals.map((t) => t.category)).toEqual([...PAYMENT_CATEGORIES]);
  });

  it("applies the shared filters", async () => {
    await seedWorld();
    const totals = await paymentHistoryTotals({ ...WIN, q: "Hist Supplier" });
    const byCat = Object.fromEntries(totals.map((t) => [t.category, t]));
    expect(byCat.raw_purchase.count).toBe(1);
    expect(byCat.biri_agent.count).toBe(0);
    expect(byCat.miscellaneous.count).toBe(0);
  });
});
