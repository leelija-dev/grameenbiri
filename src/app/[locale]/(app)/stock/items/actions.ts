"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { parseNum } from "@/lib/format";
import type { StockItemKind } from "@/generated/prisma/client";
import { createItem, ItemError, updateItem } from "@/server/stock/items";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/stock/items", locale)}${qs ? `?${qs}` : ""}`;
}

function mapErr(e: unknown): string {
  if (e instanceof ItemError) {
    return e.code === "duplicate" ? "dup" : e.code === "bad_rate" ? "rate" : "code";
  }
  throw e;
}

export async function createItemAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "warehouse.manage");
  const locale = await getLocale();

  const code = String(formData.get("code") ?? "").trim();
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const uomId = String(formData.get("uomId") ?? "");
  const kind = String(formData.get("kind") ?? "raw") as StockItemKind;
  const reorderRaw = String(formData.get("reorderLevel") ?? "").trim();
  const rateRaw = String(formData.get("consumptionPerPic") ?? "").trim();

  if (!code || !nameBn || !nameEn || !uomId) redirect(back(locale, { err: "code" }));

  try {
    await createItem({
      code,
      nameBn,
      nameEn,
      uomId,
      kind,
      reorderLevel: reorderRaw ? parseNum(reorderRaw) : null,
      consumptionPerPic: rateRaw ? parseNum(rateRaw) : null,
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapErr(e) }));
  }
  redirect(back(locale, { msg: "created" }));
}

export async function updateItemAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "warehouse.manage");
  const locale = await getLocale();

  const id = String(formData.get("id") ?? "");
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const reorderRaw = String(formData.get("reorderLevel") ?? "").trim();
  const rateRaw = String(formData.get("consumptionPerPic") ?? "").trim();
  const active = formData.get("isActive") === "1";
  if (!id || !nameBn || !nameEn) redirect(back(locale, { err: "code" }));

  try {
    await updateItem({
      id,
      nameBn,
      nameEn,
      reorderLevel: reorderRaw ? parseNum(reorderRaw) : null,
      consumptionPerPic: rateRaw ? parseNum(rateRaw) : null,
      isActive: active,
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapErr(e) }));
  }
  redirect(back(locale, { msg: "updated" }));
}
