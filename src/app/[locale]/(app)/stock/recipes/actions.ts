"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";
import type { RecipeStatus } from "@/generated/prisma/client";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { createRecipe, RecipeError, setRecipeStatus } from "@/server/stock/recipes";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/stock/recipes", locale)}${qs ? `?${qs}` : ""}`;
}

function mapErr(e: unknown): string {
  if (e instanceof RecipeError) {
    if (e.code === "bad_ratio_sum") return "ratio";
    if (e.code === "no_items") return "items";
    if (e.code === "duplicate") return "dup";
    return "item";
  }
  throw e;
}

export async function createRecipeAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "recipe.manage");
  const locale = await getLocale();

  // `code` is deliberately NOT read from the form: it is minted by
  // createRecipe as the next free RCP-### (client request 2026-12-22 - every
  // code column is generated), so the action can no longer fail on it.
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const outputStockItemId = String(formData.get("outputStockItemId") ?? "");
  const yieldRaw = String(formData.get("expectedYieldPct") ?? "").trim();
  const itemIds = formData.getAll("rawItem").map(String);
  const ratios = formData.getAll("ratio").map((v) => parseNum(String(v)));

  if (!nameBn || !nameEn || !outputStockItemId) redirect(back(locale, { err: "item" }));

  try {
    await createRecipe({
      nameBn,
      nameEn,
      outputStockItemId,
      expectedYieldPct: yieldRaw ? parseNum(yieldRaw) : null,
      items: itemIds.map((stockItemId, i) => ({ stockItemId, ratio: ratios[i] ?? 0 })),
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapErr(e) }));
  }
  redirect(back(locale, { msg: "created" }));
}

export async function setRecipeStatusAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  // Archive / restore (the soft delete and its undo) stays with recipe.manage,
  // like creating: a recipe needs no activation step - it is usable unless
  // archived (client call 2026-12-24).
  await requirePermission(session.user.id, "recipe.manage");
  const locale = await getLocale();

  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "") as RecipeStatus;
  if (!id || !["draft", "active", "archived"].includes(status)) {
    redirect(back(locale, { err: "item" }));
  }

  try {
    await setRecipeStatus(id, status, session.user.id);
  } catch (e) {
    redirect(back(locale, { err: mapErr(e) }));
  }
  redirect(back(locale, { msg: "status" }));
}
