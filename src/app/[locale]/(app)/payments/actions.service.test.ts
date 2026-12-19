import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { recordMiscPaymentAction } from "./actions";

/**
 * Misc-payment action tests: session -> permission -> parse -> service ->
 * redirect. The redirect target is the action's only user-visible outcome.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.paymentRecord.deleteMany({});
});

const base = {
  payee: "Electricity bill",
  amount: "500",
  paidOn: "2026-12-01",
  method: "cash",
  note: "monthly",
};

describe("recordMiscPaymentAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(recordMiscPaymentAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without payment.write", async () => {
    actAs("no-such-user");
    await expect(recordMiscPaymentAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("stores the misc payment and redirects with msg=created", async () => {
    await recordMiscPaymentAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe("/payments?msg=created");
    const rows = await prisma.paymentRecord.findMany();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(500);
    expect(rows[0].kind).toBe("misc");
    expect(rows[0].payee).toBe("Electricity bill");
    // No polymorphic party: misc rows keep both party columns null.
    expect(rows[0].partyType).toBeNull();
    expect(rows[0].partyId).toBeNull();
    expect(rows[0].recordedById).toBe(FIX.userId);
  });

  it("parses a BENGALI amount", async () => {
    await recordMiscPaymentAction(form({ ...base, amount: "১,২৫০" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/payments?msg=created");
    const rows = await prisma.paymentRecord.findMany();
    expect(Number(rows[0].amount)).toBe(1250);
  });

  it("maps a missing payee to err=payee", async () => {
    await recordMiscPaymentAction(form({ ...base, payee: "  " })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=payee");
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("maps a zero amount to err=amount", async () => {
    await recordMiscPaymentAction(form({ ...base, amount: "০" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=amount");
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("maps a missing amount to err=amount (empty string is not a number)", async () => {
    await recordMiscPaymentAction(form({ ...base, amount: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=amount");
  });

  it("maps an unparseable date to err=amount", async () => {
    await recordMiscPaymentAction(form({ ...base, paidOn: "not-a-date" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?err=amount");
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("coerces an unknown method rather than rejecting the payment", async () => {
    await recordMiscPaymentAction(form({ ...base, method: "cheque" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/payments?msg=created");
    const rows = await prisma.paymentRecord.findMany();
    expect(rows[0].method).toBe("other");
  });
});
