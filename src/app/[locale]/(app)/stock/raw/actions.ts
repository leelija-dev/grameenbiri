"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { StockMovementKind } from "@/generated/prisma/client";

import { auth } from "@/lib/auth";
import { parseNum } from "@/lib/format";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { createMovement, StockError } from "@/server/stock/movements";
import {
  createPurchaseReceipt,
  PurchaseError,
  returnPurchaseLines,
  type PurchaseLineInput,
} from "@/server/stock/purchases";
import { RecipeError, revertBatch, runBatch } from "@/server/stock/recipes";

const BACK = "/stock/raw";

/**
 * Every redirect lands back on THE TAB the form lives on (?tab=...), so a
 * saved/failed submit never throws the user to another tab. Key order in
 * `params` decides query order - the service tests assert the full string.
 */
function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref(BACK, locale)}${qs ? `?${qs}` : ""}`;
}

/** Accepts Latin OR Bengali digits (type=decimal inputs send raw strings). */
function num(v: FormDataEntryValue | null): number {
  return parseNum(String(v ?? "").trim());
}

/**
 * The corrections this menu owns: opening stock, mixing in/out, returns and
 * adjustments. `purchase` is NOT here - purchases go through the receipt
 * form below, which stamps every line with the receipt it belongs to.
 */
const CORRECTION_KINDS: StockMovementKind[] = [
  "opening",
  "mix_in",
  "mix_out",
  "return",
  "adjustment",
];

function mapStockError(e: unknown): string {
  if (e instanceof StockError) {
    switch (e.code) {
      case "insufficient":
        return "insufficient";
      case "no_path":
        return "no_path";
      case "bad_qty":
        return "bad_qty";
      case "empty":
        return "empty";
      default:
        return "inactive";
    }
  }
  throw e;
}

/** Opening / mixing / return / adjustment entry (the old generic form). */
export async function recordCorrectionAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.write");
  const locale = await getLocale();

  const kind = String(formData.get("kind") ?? "") as StockMovementKind;
  const stockItemId = String(formData.get("stockItemId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const note = String(formData.get("note") ?? "").trim() || null;
  const dateRaw = String(formData.get("occurredAt") ?? "");

  if (!CORRECTION_KINDS.includes(kind)) redirect(back(locale, { tab: "adjustment", err: "bad_kind" }));

  // Mixed-UoM lines arrive as parallel arrays: uom_0..n / qty_0..n.
  // parseNum: staff may type Bengali digits (৭) - Number("৭") is NaN, which
  // would hit the DB as NULL and 500.
  const uomIds = formData.getAll("uom").map(String);
  const qtys = formData.getAll("qty").map((v) => parseNum(String(v)));
  const lines = uomIds.map((uomId, i) => ({ uomId, qty: qtys[i] ?? 0 }));

  if (!stockItemId || !warehouseId || lines.length === 0) {
    redirect(back(locale, { tab: "adjustment", err: "empty" }));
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
    redirect(back(locale, { tab: "adjustment", err: mapStockError(e) }));
  }
  redirect(back(locale, { tab: "adjustment", msg: "created" }));
}

/** One row of the receipt's item picker: item + warehouse + one UoM line. */
type RawRow = { stockItemId: string; warehouseId: string; uomId: string; qty: number; lineAmount: number | null };

function readRows(formData: FormData): RawRow[] {
  const count = Math.max(0, Math.trunc(num(formData.get("line_count")) || 0));
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const amountRaw = String(formData.get(`line_amount_${i}`) ?? "").trim();
    rows.push({
      stockItemId: String(formData.get(`line_item_${i}`) ?? "").trim(),
      warehouseId: String(formData.get(`line_wh_${i}`) ?? "").trim(),
      uomId: String(formData.get(`line_uom_${i}`) ?? "").trim(),
      qty: num(formData.get(`line_qty_${i}`)),
      // Empty = qty-only line; junk parses to NaN and the service rejects it.
      lineAmount: amountRaw ? num(amountRaw) : null,
    });
  }
  return rows;
}

function mapPurchaseError(e: unknown): string {
  if (e instanceof PurchaseError) {
    switch (e.code) {
      case "bad_date":
        return "date";
      case "bad_image":
        return "image";
      case "too_much":
        return "too_much";
      case "empty":
      case "missing":
        return "empty";
      default:
        return "bad_qty";
    }
  }
  if (e instanceof StockError) return mapStockError(e);
  throw e;
}

/** Recipe/batch errors from the Blend tab (run + revert). */
function mapRecipeError(e: unknown): string {
  if (e instanceof RecipeError) {
    switch (e.code) {
      case "insufficient":
        return "insufficient";
      case "not_active":
        return "not_active";
      case "bad_output":
        return "output";
      case "already_reverted":
        return "already_reverted";
      default:
        return "item";
    }
  }
  if (e instanceof StockError) return mapStockError(e);
  if (e instanceof PurchaseError) return mapPurchaseError(e);
  throw e;
}

/**
 * Purchase receipt (Stock → Raw Material): header + one `purchase` movement
 * per line, all in ONE transaction. The image travels with the FormData as
 * a File entry and is validated (mime allow-list, 5 MB cap) before it can
 * reach the database.
 */
export async function createPurchaseAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.purchase");
  const locale = await getLocale();

  const rows = readRows(formData);
  // An incomplete row is a malformed post, not something to silently drop:
  // the receipt would record FEWER lines than the form showed.
  if (rows.length === 0 || rows.some((r) => !r.stockItemId || !r.warehouseId || !r.uomId)) {
    redirect(back(locale, { tab: "purchase", err: "empty" }));
  }
  const items: PurchaseLineInput[] = rows.map((r) => ({
    stockItemId: r.stockItemId,
    warehouseId: r.warehouseId,
    lines: [{ uomId: r.uomId, qty: r.qty }],
    lineAmount: r.lineAmount,
  }));

  const file = formData.get("image");
  const imageBytes = file instanceof File && file.size > 0 ? Buffer.from(await file.arrayBuffer()) : null;
  const imageMime = file instanceof File && file.size > 0 ? file.type : null;

  const amountRaw = String(formData.get("totalAmount") ?? "").trim();

  try {
    await createPurchaseReceipt({
      supplier: String(formData.get("supplier") ?? "").trim() || null,
      receiptDateIso: String(formData.get("receiptDate") ?? ""),
      note: String(formData.get("note") ?? "").trim() || null,
      totalAmount: amountRaw ? num(amountRaw) : null,
      imageBytes,
      imageMime,
      items,
      enteredById: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { tab: "purchase", err: mapPurchaseError(e) }));
  }
  redirect(back(locale, { tab: "purchase", msg: "purchased" }));
}

/**
 * Purchase return (Purchase tab): one `purchase_return` movement per line
 * with qty > 0, all stamped with the receipt they undo. The service checks
 * the lines against purchased - already-returned BEFORE anything is posted.
 */
export async function returnPurchaseAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.purchase");
  const locale = await getLocale();

  const receiptId = String(formData.get("receiptId") ?? "");
  const note = String(formData.get("note") ?? "").trim() || null;
  const count = Math.max(0, Math.trunc(num(formData.get("line_count")) || 0));

  const lines: { stockItemId: string; warehouseId: string; uomId: string; qty: number }[] = [];
  for (let i = 0; i < count; i++) {
    lines.push({
      stockItemId: String(formData.get(`line_item_${i}`) ?? "").trim(),
      warehouseId: String(formData.get(`line_wh_${i}`) ?? "").trim(),
      uomId: String(formData.get(`line_uom_${i}`) ?? "").trim(),
      qty: num(formData.get(`line_qty_${i}`)),
    });
  }
  // All-zero is an empty return, not a bad request.
  if (!receiptId || lines.length === 0 || lines.every((l) => !l.qty)) {
    redirect(back(locale, { tab: "purchase", err: "empty" }));
  }

  try {
    await returnPurchaseLines({
      receiptId,
      lines,
      note,
      enteredById: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { tab: "purchase", err: mapPurchaseError(e) }));
  }
  redirect(back(locale, { tab: "purchase", msg: "returned" }));
}

/** Run a recipe batch from the Blend tab (same service as /stock/recipes). */
export async function runMixAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "production.batch_write");
  const locale = await getLocale();

  const recipeId = String(formData.get("recipeId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const outputQty = num(formData.get("outputQty"));
  const lossQty = num(formData.get("lossQty"));
  const note = String(formData.get("note") ?? "").trim() || null;

  if (!recipeId || !warehouseId) redirect(back(locale, { tab: "blend", err: "item" }));

  try {
    await runBatch({ recipeId, warehouseId, outputQty, lossQty, note, actorId: session.user.id });
  } catch (e) {
    redirect(back(locale, { tab: "blend", err: mapRecipeError(e) }));
  }
  redirect(back(locale, { tab: "blend", msg: "mixed" }));
}

/** One-click revert: posts the opposite movements of a batch. */
export async function revertBatchAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "production.batch_write");
  const locale = await getLocale();

  const batchId = String(formData.get("batchId") ?? "");
  if (!batchId) redirect(back(locale, { tab: "blend", err: "item" }));

  try {
    await revertBatch({ batchId, actorId: session.user.id });
  } catch (e) {
    redirect(back(locale, { tab: "blend", err: mapRecipeError(e) }));
  }
  redirect(back(locale, { tab: "blend", msg: "reverted" }));
}
