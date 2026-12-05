"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";
import type { RecipeStatus } from "@/generated/prisma/client";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { createRecipe, RecipeError, runBatch, setRecipeStatus } from "@/server/stock/recipes";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/stock/recipes", locale)}${qs ? `?${qs}` : ""}`;
}

function mapErr(e: unknown): string {
  if (e instanceof RecipeError) {
    if (e.code === "bad_ratio_sum") return "ratio";
    if (e.code === "no_items") return "items";
    if (e.code === "duplicate") return "dup";
    if (e.code === "insufficient") return "insufficient";
    if (e.code === "not_active") return "not_active";
    if (e.code === "bad_output") return "output";
    return "item";
  }
  throw e;
}

export async function createRecipeAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "recipe.manage");
  const locale = await getLocale();

  const code = String(formData.get("code") ?? "").trim();
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const outputStockItemId = String(formData.get("outputStockItemId") ?? "");
  const yieldRaw = String(formData.get("expectedYieldPct") ?? "").trim();
  const itemIds = formData.getAll("rawItem").map(String);
  const ratios = formData.getAll("ratio").map((v) => parseNum(String(v)));

  if (!code || !nameBn || !nameEn || !outputStockItemId) redirect(back(locale, { err: "item" }));

  try {
    await createRecipe({
      code,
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

export async function runBatchAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "production.batch_write");
  const locale = await getLocale();

  const recipeId = String(formData.get("recipeId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const outputQty = parseNum(String(formData.get("outputQty")));
  const lossQty = parseNum(String(formData.get("lossQty") || "0"));
  const note = String(formData.get("note") ?? "").trim() || null;

  if (!recipeId || !warehouseId) redirect(back(locale, { err: "item" }));

  try {
    const result = await runBatch({
      recipeId,
      warehouseId,
      outputQty,
      lossQty,
      note,
      actorId: session.user.id,
    });
    redirect(back(locale, { msg: `batch:${result.batchNo}` }));
  } catch (e) {
    redirect(back(locale, { err: mapErr(e) }));
  }
}
