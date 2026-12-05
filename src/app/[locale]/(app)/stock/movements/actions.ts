"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { StockMovementKind } from "@/generated/prisma/client";

import { auth } from "@/lib/auth";
import { parseNum } from "@/lib/format";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { createMovement, StockError } from "@/server/stock/movements";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/stock/movements", locale)}${qs ? `?${qs}` : ""}`;
}

export async function recordMovementAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.write");
  const locale = await getLocale();

  const kind = String(formData.get("kind") ?? "") as StockMovementKind;
  const stockItemId = String(formData.get("stockItemId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const note = String(formData.get("note") ?? "").trim() || null;
  const dateRaw = String(formData.get("occurredAt") ?? "");

  // Mixed-UoM lines arrive as parallel arrays: uom_0..n / qty_0..n.
  // parseNum: staff may type Bengali digits (৭) - Number("৭") is NaN, which
  // would hit the DB as NULL and 500.
  const uomIds = formData.getAll("uom").map(String);
  const qtys = formData.getAll("qty").map((v) => parseNum(String(v)));
  const lines = uomIds.map((uomId, i) => ({ uomId, qty: qtys[i] ?? 0 }));

  if (!kind || !stockItemId || !warehouseId || lines.length === 0) {
    redirect(back(locale, { err: "empty" }));
  }

  try {
    await createMovement({
      kind,
      stockItemId,
      warehouseId,
      lines,
      note,
      occurredAt: dateRaw ? new Date(dateRaw) : new Date(),
      enteredById: session.user.id,
    });
  } catch (e) {
    if (e instanceof StockError) {
      redirect(back(locale, { err: e.code }));
    }
    throw e;
  }
  redirect(back(locale, { msg: "created" }));
}
