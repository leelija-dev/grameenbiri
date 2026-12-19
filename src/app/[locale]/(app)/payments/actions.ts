"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { createMiscPayment, PaymentError } from "@/server/payments";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/payments", locale)}${qs ? `?${qs}` : ""}`;
}

/**
 * The Payments page's only write path: a miscellaneous payment (free-text
 * payee, kind=misc). Party-based payments are recorded where they happen
 * (register add-payment, packaging entry, purchase receipt) and show up in
 * the history through the read-time union.
 */
export async function recordMiscPaymentAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "payment.write");
  const locale = await getLocale();

  const payee = String(formData.get("payee") ?? "").trim();
  if (!payee) redirect(back(locale, { err: "payee" }));

  try {
    await createMiscPayment({
      payee,
      amount: parseNum(String(formData.get("amount") ?? "")),
      paidOnIso: String(formData.get("paidOn") ?? ""),
      method: String(formData.get("method") ?? "cash"),
      note: String(formData.get("note") ?? "").trim() || null,
      actorId: session.user.id,
    });
  } catch (e) {
    if (e instanceof PaymentError) {
      redirect(back(locale, { err: e.code === "bad_party" ? "payee" : "amount" }));
    }
    throw e;
  }
  redirect(back(locale, { msg: "created" }));
}
