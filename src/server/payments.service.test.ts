import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { PaymentError, createPayment, listPayments, paymentTotals } from "@/server/payments";

import { FIX, cleanFixtures, cleanPayments, ensureAppendOnlyProbe, seedFixtures } from "../../test/service-fixtures";

/**
 * Service tests for the manual payment ledger (PLAN M5/M8).
 *
 * Runs against a real MariaDB (pnpm test:service) because the append-only
 * guarantee is enforced by database triggers - see the first test, which would
 * pass trivially against a mock.
 */

const base = {
  partyType: "agent" as const,
  partyId: FIX.agentId,
  kind: "advance" as const,
  amount: 500,
  paidOnIso: "2026-12-01",
  method: "cash",
  actorId: FIX.userId,
};

beforeAll(seedFixtures);
// Payments accumulate within a file (afterAll is too late for the tests in
// between), so every test starts from an empty ledger.
beforeEach(cleanPayments);
afterAll(cleanFixtures);

describe("append-only enforcement (database, not application)", () => {
  it("rejects UPDATE and DELETE on audit_log", async () => {
    const probe = await ensureAppendOnlyProbe();

    await expect(
      prisma.auditLog.update({ where: { id: probe.id }, data: { action: "tampered" } }),
    ).rejects.toThrow();
    await expect(prisma.auditLog.delete({ where: { id: probe.id } })).rejects.toThrow();

    // Still the original row.
    const row = await prisma.auditLog.findUnique({ where: { id: probe.id } });
    expect(row?.action).toBe("append_only_probe");
  });
});

describe("createPayment validation", () => {
  it.each([
    ["zero", 0],
    ["negative", -10],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("rejects a %s amount", async (_label, amount) => {
    await expect(createPayment({ ...base, amount })).rejects.toThrow(PaymentError);
  });

  it("rejects an unparseable date", async () => {
    await expect(createPayment({ ...base, paidOnIso: "not-a-date" })).rejects.toThrow(PaymentError);
  });

  it.each([
    ["agent", "no-such-agent"],
    ["weekly_record", "no-such-record"],
    ["staff", "no-such-user"],
  ] as const)("rejects an unknown %s party", async (partyType, partyId) => {
    await expect(createPayment({ ...base, partyType, partyId })).rejects.toThrow(PaymentError);
  });

  it("reports the specific code, not just 'an error'", async () => {
    await expect(createPayment({ ...base, amount: 0 })).rejects.toMatchObject({ code: "bad_qty" });
    await expect(createPayment({ ...base, partyId: "nope" })).rejects.toMatchObject({
      code: "bad_party",
    });
  });
});

describe("createPayment happy path", () => {
  it("stores the payment and writes an audit row keyed to it", async () => {
    const payment = await createPayment({ ...base, amount: 1250.5, note: "weekly advance" });

    expect(payment.partyType).toBe("agent");
    expect(Number(payment.amount)).toBe(1250.5);
    expect(payment.note).toBe("weekly advance");

    // Audit rows are append-only and keyed by entityId, so a leftover from a
    // previous run cannot make this pass by accident.
    const audit = await prisma.auditLog.findFirst({
      where: { action: "payment_recorded", entityId: payment.id },
    });
    expect(audit).not.toBeNull();
    expect(audit?.accountId).toBe(FIX.userId);
    expect(audit?.after).toMatchObject({ amount: 1250.5, kind: "advance" });
  });

  it("coerces an unknown payment method to 'other'", async () => {
    const payment = await createPayment({ ...base, method: "cheque" as never });
    expect(payment.method).toBe("other");
  });

  it("accepts a staff party", async () => {
    const payment = await createPayment({
      ...base,
      partyType: "staff",
      partyId: FIX.userId,
      kind: "payment",
    });
    expect(payment.partyType).toBe("staff");
  });
});

describe("listPayments", () => {
  it("filters by party type, party and kind", async () => {
    await createPayment({ ...base, kind: "advance", amount: 100 });
    await createPayment({ ...base, kind: "payment", amount: 200 });
    await createPayment({ ...base, partyType: "staff", partyId: FIX.userId, kind: "advance" });

    const agentOnly = await listPayments({ partyType: "agent" });
    expect(agentOnly).toHaveLength(2);
    expect(agentOnly.every((p) => p.partyType === "agent")).toBe(true);

    const forAgent = await listPayments({ partyId: FIX.agentId });
    expect(forAgent).toHaveLength(2);

    const advances = await listPayments({ kind: "advance", partyType: "agent" });
    expect(advances).toHaveLength(1);
    expect(Number(advances[0].amount)).toBe(100);

    const limited = await listPayments({ partyId: FIX.agentId, take: 1 });
    expect(limited).toHaveLength(1);
  });

  it("orders newest paidOn first", async () => {
    await createPayment({ ...base, paidOnIso: "2026-12-01", amount: 10 });
    await createPayment({ ...base, paidOnIso: "2026-12-05", amount: 20 });

    const rows = await listPayments({ partyId: FIX.agentId });
    expect(rows.map((r) => r.paidOn.toISOString().slice(0, 10))).toEqual(["2026-12-05", "2026-12-01"]);
  });
});

describe("paymentTotals", () => {
  it("sums per kind for one party only", async () => {
    await createPayment({ ...base, kind: "advance", amount: 1000 });
    await createPayment({ ...base, kind: "advance", amount: 500 });
    await createPayment({ ...base, kind: "payment", amount: 250 });
    // A different party must not leak into these totals.
    await createPayment({ ...base, partyType: "staff", partyId: FIX.userId, kind: "advance", amount: 9999 });

    const totals = await paymentTotals("agent", FIX.agentId);
    const byKind = Object.fromEntries(totals.map((t) => [t.kind, t]));

    expect(byKind.advance).toEqual({ kind: "advance", total: 1500, count: 2 });
    expect(byKind.payment).toEqual({ kind: "payment", total: 250, count: 1 });
    expect(totals).toHaveLength(2);
  });

  it("returns an empty list when nothing matches", async () => {
    const totals = await paymentTotals("agent", "no-such-party");
    expect(totals).toEqual([]);
  });
});
