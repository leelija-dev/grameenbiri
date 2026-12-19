import type { PaymentKind, PaymentPartyType } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

/**
 * Manual payment ledger (PLAN M5/M8) - data only, no gateway.
 *
 * Records money given against a party (weekly record, agent, staff) with
 * method + note. Totals are per-kind sums; the register's cumulative DUE
 * stays the authoritative "balance" for agents (no invented formula here).
 */

export class PaymentError extends Error {
  constructor(public code: "bad_qty" | "bad_party" | "missing") {
    super(code);
    this.name = "PaymentError";
  }
}

export type PaymentInput = {
  partyType: PaymentPartyType;
  partyId: string;
  kind: PaymentKind;
  amount: number;
  paidOnIso: string;
  method: string;
  note?: string | null;
  actorId: string;
};

const METHODS = ["cash", "bank", "bKash", "nagad", "other"];

export async function createPayment(input: PaymentInput) {
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new PaymentError("bad_qty");
  if (!METHODS.includes(input.method)) input.method = "other";

  const paidOn = new Date(input.paidOnIso);
  if (Number.isNaN(paidOn.getTime())) throw new PaymentError("bad_qty");

  // Validate the polymorphic party exists.
  if (input.partyType === "agent") {
    const a = await prisma.agent.findFirst({ where: { id: input.partyId, deletedAt: null }, select: { id: true } });
    if (!a) throw new PaymentError("bad_party");
  } else {
    const u = await prisma.user.findFirst({ where: { id: input.partyId, deletedAt: null }, select: { id: true } });
    if (!u) throw new PaymentError("bad_party");
  }

  const payment = await prisma.paymentRecord.create({
    data: {
      partyType: input.partyType,
      partyId: input.partyId,
      kind: input.kind,
      amount: input.amount,
      paidOn,
      method: input.method as never,
      note: input.note ?? null,
      recordedById: input.actorId,
    },
  });

  await recordAudit({
    accountId: input.actorId,
    action: "payment_recorded",
    entity: "payment_record",
    entityId: payment.id,
    after: {
      partyType: input.partyType,
      partyId: input.partyId,
      kind: input.kind,
      amount: input.amount,
      method: input.method,
    },
  });
  return payment;
}

export type MiscPaymentInput = {
  /** Free-text payee - misc payments are not tied to an agent/staff party. */
  payee: string;
  amount: number;
  paidOnIso: string;
  method: string;
  note?: string | null;
  actorId: string;
};

/**
 * Miscellaneous payment (the Payments page's only write path): a free-text
 * payee with no polymorphic party - partyType/partyId stay null, kind=misc.
 * Everything else in PaymentRecord keeps its legacy meaning, so the
 * payment_ledger report picks these rows up unchanged.
 */
export async function createMiscPayment(input: MiscPaymentInput) {
  const payee = input.payee.trim();
  if (!payee) throw new PaymentError("bad_party");
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new PaymentError("bad_qty");
  if (!METHODS.includes(input.method)) input.method = "other";

  const paidOn = new Date(input.paidOnIso);
  if (Number.isNaN(paidOn.getTime())) throw new PaymentError("bad_qty");

  const payment = await prisma.paymentRecord.create({
    data: {
      kind: "misc",
      payee,
      amount: input.amount,
      paidOn,
      method: input.method as never,
      note: input.note ?? null,
      recordedById: input.actorId,
    },
  });

  await recordAudit({
    accountId: input.actorId,
    action: "payment_recorded",
    entity: "payment_record",
    entityId: payment.id,
    after: { kind: "misc", payee, amount: input.amount, method: input.method },
  });
  return payment;
}

export type PaymentFilters = {
  partyType?: PaymentPartyType;
  partyId?: string;
  kind?: PaymentKind;
  take?: number;
  skip?: number;
};

export async function listPayments(filters: PaymentFilters = {}) {
  return prisma.paymentRecord.findMany({
    where: {
      ...(filters.partyType ? { partyType: filters.partyType } : {}),
      ...(filters.partyId ? { partyId: filters.partyId } : {}),
      ...(filters.kind ? { kind: filters.kind } : {}),
    },
    orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }],
    take: filters.take ?? 100,
    skip: filters.skip ?? 0,
    include: { recordedBy: { select: { name: true } } },
  });
}

/** Per-kind totals for a party (or all parties of a type). */
export async function paymentTotals(partyType?: PaymentPartyType, partyId?: string) {
  const rows = await prisma.paymentRecord.groupBy({
    by: ["kind"],
    where: {
      ...(partyType ? { partyType } : {}),
      ...(partyId ? { partyId } : {}),
    },
    _sum: { amount: true },
    _count: { id: true },
  });
  return rows.map((r) => ({
    kind: r.kind,
    total: Number(r._sum.amount ?? 0),
    count: r._count.id,
  }));
}
