"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { parseNum } from "@/lib/format";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { StockError } from "@/server/stock/movements";
import { BatchReceiptError, createBatchReceipt } from "@/server/stock/batch-receipts";

const BACK = "/stock/packaged";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref(BACK, locale)}${qs ? `?${qs}` : ""}`;
}

function num(v: FormDataEntryValue | null): number {
  return parseNum(String(v ?? "").trim());
}

function mapError(e: unknown): string {
  if (e instanceof BatchReceiptError) {
    switch (e.code) {
      case "bad_date":
        return "date";
      case "missing":
        return "not_found";
      case "not_open":
        return "not_open";
      default:
        return "bad_qty";
    }
  }
  if (e instanceof StockError) {
    switch (e.code) {
      case "insufficient":
        return "insufficient";
      case "no_path":
        return "no_path";
      default:
        return "bad_qty";
    }
  }
  throw e;
}

/**
 * Menu 3: a batch of finished/ready packaged product coming back from the
 * packaging agent → warehouse IN (from_packaging). Linking an open
 * assignment fulfils it in the same transaction.
 */
export async function createBatchReceiptAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.receive");
  const locale = await getLocale();

  const assignmentId = String(formData.get("assignmentId") ?? "").trim() || null;
  const packagingAgentId = String(formData.get("packagingAgentId") ?? "").trim() || null;
  const stockItemId = String(formData.get("stockItemId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const qty = num(formData.get("qty"));
  const note = String(formData.get("note") ?? "").trim() || null;
  const batchNo = String(formData.get("batchNo") ?? "").trim() || null;
  const dateRaw = String(formData.get("entryDate") ?? "");

  if (!stockItemId || !warehouseId) redirect(back(locale, { err: "empty" }));

  try {
    await createBatchReceipt({
      entryDateIso: dateRaw,
      batchNo,
      packagingAgentId,
      assignmentId,
      stockItemId,
      warehouseId,
      qty,
      note,
      enteredById: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapError(e) }));
  }
  redirect(back(locale, { msg: "received" }));
}
