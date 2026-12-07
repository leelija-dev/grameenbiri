import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { recordPaymentAction } from "./actions";

/**
 * Payment action tests (PLAN M8): session -> permission -> parse -> service ->
 * redirect. The redirect target is the action's only user-visible outcome.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.paymentRecord.deleteMany({});
});

const base = {
  partyType: "agent",
  partyId: FIX.agentId,
  kind: "advance",
  amount: "500",
  paidOn: "2026-12-01",
  method: "cash",
  note: "weekly advance",
};

describe("recordPaymentAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(recordPaymentAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without payment.write", async () => {
    actAs("no-such-user");
    await expect(recordPaymentAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("stores the payment and redirects with msg=created", async () => {
    await recordPaymentAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe("/payments?msg=created");
    const rows = await prisma.paymentRecord.findMany();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(500);
    expect(rows[0].partyType).toBe("agent");
    expect(rows[0].recordedById).toBe(FIX.userId);
  });

  it("parses a BENGALI amount", async () => {
    await recordPaymentAction(form({ ...base, amount: "১,২৫০" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/payments?msg=created");
    const rows = await prisma.paymentRecord.findMany();
    expect(Number(rows[0].amount)).toBe(1250);
  });

  it("maps an unknown party to err=party", async () => {
    await recordPaymentAction(form({ ...base, partyId: "ghost" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=party");
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("maps a zero amount to err=amount", async () => {
    await recordPaymentAction(form({ ...base, amount: "০" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=amount");
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("maps a missing amount to err=amount (empty string is not a number)", async () => {
    await recordPaymentAction(form({ ...base, amount: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=amount");
  });

  it("maps an unparseable date to err=amount", async () => {
    await recordPaymentAction(form({ ...base, paidOn: "not-a-date" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=amount");
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("coerces an unknown method rather than rejecting the payment", async () => {
    await recordPaymentAction(form({ ...base, method: "cheque" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?msg=created");
    const rows = await prisma.paymentRecord.findMany();
    expect(rows[0].method).toBe("other");
  });
});
