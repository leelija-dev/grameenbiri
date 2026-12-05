"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";
import type { PaymentKind, PaymentPartyType } from "@/generated/prisma/client";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { createPayment, PaymentError } from "@/server/payments";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/payments", locale)}${qs ? `?${qs}` : ""}`;
}

export async function recordPaymentAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "payment.write");
  const locale = await getLocale();

  try {
    await createPayment({
      partyType: String(formData.get("partyType") ?? "") as PaymentPartyType,
      partyId: String(formData.get("partyId") ?? ""),
      kind: String(formData.get("kind") ?? "payment") as PaymentKind,
      amount: parseNum(String(formData.get("amount"))),
      paidOnIso: String(formData.get("paidOn") ?? ""),
      method: String(formData.get("method") ?? "cash"),
      note: String(formData.get("note") ?? "").trim() || null,
      actorId: session.user.id,
    });
  } catch (e) {
    if (e instanceof PaymentError) {
      redirect(back(locale, { err: e.code === "bad_party" ? "party" : "amount" }));
    }
    throw e;
  }
  redirect(back(locale, { msg: "created" }));
}
