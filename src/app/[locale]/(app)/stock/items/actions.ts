"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { parseNum } from "@/lib/format";
import type { StockItemKind } from "@/generated/prisma/client";
import { createItem, ItemError, updateItem } from "@/server/stock/items";
import { setItemStock, StockError } from "@/server/stock/movements";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/stock/items", locale)}${qs ? `?${qs}` : ""}`;
}

function mapErr(e: unknown): string {
  if (e instanceof ItemError) {
    if (e.code === "duplicate") return "dup";
    if (e.code === "bad_rate") return "rate";
    if (e.code === "bad_recipe") return "recipe";
    return "code";
  }
  throw e;
}

export async function createItemAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "warehouse.manage");
  const locale = await getLocale();

  // `code` is deliberately NOT read: it is minted by createItem as the next
  // free ITM-### (client request 2026-12-22 - every code column is generated).
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const uomId = String(formData.get("uomId") ?? "");
  const kind = String(formData.get("kind") ?? "raw") as StockItemKind;
  const recipeId = String(formData.get("recipeId") ?? "").trim();
  const reorderRaw = String(formData.get("reorderLevel") ?? "").trim();
  const rateRaw = String(formData.get("consumptionPerPic") ?? "").trim();

  if (!nameBn || !nameEn || !uomId) redirect(back(locale, { err: "code" }));

  try {
    await createItem({
      nameBn,
      nameEn,
      uomId,
      kind,
      recipeId: recipeId || null,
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
  const recipeId = String(formData.get("recipeId") ?? "").trim();
  const reorderRaw = String(formData.get("reorderLevel") ?? "").trim();
  const rateRaw = String(formData.get("consumptionPerPic") ?? "").trim();
  const active = formData.get("isActive") === "1";
  if (!id || !nameBn || !nameEn) redirect(back(locale, { err: "code" }));

  try {
    await updateItem({
      id,
      nameBn,
      nameEn,
      // Always sent: the dialog renders the select for blends (possibly with
      // an empty value, which the service rejects) and omits it otherwise -
      // either way the service re-checks against the item's kind.
      recipeId: recipeId || null,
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

/** StockError code -> the flash code the items page maps to a message. */
function mapStockErr(code: string): string {
  switch (code) {
    case "insufficient":
      return "stockins";
    case "item_inactive":
    case "warehouse_missing":
      return "stockinactive";
    default:
      return "stockqty"; // bad_qty / empty
  }
}

/**
 * Set absolute stock levels per warehouse from the Items-page stock modal.
 *
 * `data.correct` is seeded admin-only, so this is an admin correction for
 * now - widening it later is granting the permission per user, not a code
 * change. Quantities arrive as parallel warehouseId[]/qty[] arrays (the
 * modal renders one pair per active warehouse).
 */
export async function setItemStockAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "data.correct");
  const locale = await getLocale();

  const stockItemId = String(formData.get("stockItemId") ?? "");
  const warehouseIds = formData.getAll("warehouseId").map(String);
  // parseNum: staff may type Bengali digits (৭) - and an EMPTY field must be
  // NaN, not 0, so a cleared input cannot silently zero a warehouse.
  const qtys = formData.getAll("qty").map((v) => parseNum(String(v)));

  if (!stockItemId || warehouseIds.length === 0 || warehouseIds.length !== qtys.length) {
    redirect(back(locale, { err: "stockqty" }));
  }

  try {
    await setItemStock({
      stockItemId,
      entries: warehouseIds.map((warehouseId, i) => ({
        warehouseId,
        quantity: qtys[i] ?? Number.NaN,
      })),
      enteredById: session.user.id,
    });
  } catch (e) {
    if (e instanceof StockError) redirect(back(locale, { err: mapStockErr(e.code) }));
    throw e;
  }
  redirect(back(locale, { msg: "stock" }));
}
