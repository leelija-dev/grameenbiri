"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { parseNum } from "@/lib/format";
import { StockError } from "@/server/stock/movements";
import {
  createPackagingEntry,
  correctPackagingEntry,
  PackagingError,
  type PackagingSourceLine,
} from "@/server/packaging";

const BACK = "/packaging";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref(BACK, locale)}${qs ? `?${qs}` : ""}`;
}

/** Accepts Latin OR Bengali digits (type=decimal inputs send raw strings). */
function num(v: FormDataEntryValue | null): number {
  return parseNum(String(v ?? "").trim());
}

/**
 * Failure -> `?err=` code. Every code here has a message on the packaging
 * page; an unmapped code would render nothing (silent failure), so anything
 * unknown is rethrown rather than guessed at.
 */
function mapCreateError(e: unknown): string {
  if (e instanceof PackagingError) {
    switch (e.code) {
      case "bad_date":
        return "date";
      case "bad_source":
        return "source";
      case "bad_output":
        return "output";
      case "conversion_missing":
        return "conversion";
      default:
        return "qty";
    }
  }
  if (e instanceof StockError) {
    switch (e.code) {
      case "insufficient":
        return "insufficient";
      case "item_inactive":
      case "warehouse_missing":
      case "no_path":
        return "stock";
      default:
        return "qty";
    }
  }
  throw e;
}

/** Source lines posted by the dialog: `src_count` rows of item/wh/qty. */
function readSources(formData: FormData): PackagingSourceLine[] {
  const count = Math.max(0, Math.trunc(num(formData.get("src_count")) || 0));
  const sources: PackagingSourceLine[] = [];
  for (let i = 0; i < count; i++) {
    sources.push({
      stockItemId: String(formData.get(`src_item_${i}`) ?? "").trim(),
      warehouseId: String(formData.get(`src_wh_${i}`) ?? "").trim(),
      quantity: num(formData.get(`src_qty_${i}`)),
    });
  }
  return sources;
}

export async function createPackagingAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "packaging.entry");
  const locale = await getLocale();

  try {
    await createPackagingEntry({
      entryDateIso: String(formData.get("entryDate") ?? ""),
      // The dialog no longer asks for brand counts or bags - the columns stay
      // on the register (0 on new rows) until the brand split is added. A
      // missing field parses to NaN, so default it rather than reject it.
      bindu: num(formData.get("bindu")) || 0,
      gram: num(formData.get("gram")) || 0,
      filter: num(formData.get("filter")) || 0,
      other: num(formData.get("other")) || 0,
      bag: num(formData.get("bag")) || 0,
      work: num(formData.get("work")),
      payDateIso: String(formData.get("payDate") ?? "") || null,
      payAmount: num(formData.get("payAmount")) || 0,
      remarks: String(formData.get("remarks") ?? "").trim() || null,
      outputWarehouseId: String(formData.get("outputWarehouseId") ?? "").trim(),
      sources: readSources(formData),
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapCreateError(e) }));
  }
  redirect(back(locale, { msg: "created" }));
}

export async function correctPackagingAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  // Corrections are admin-only (PLAN M10): data.correct is seeded admin-only.
  await requirePermission(session.user.id, "data.correct");
  const locale = await getLocale();

  const id = String(formData.get("id") ?? "");
  if (!id) redirect(back(locale, { err: "qty" }));

  try {
    await correctPackagingEntry(
      id,
      {
        entryDateIso: String(formData.get("entryDate") ?? "") || undefined,
        bindu: num(formData.get("bindu")),
        gram: num(formData.get("gram")),
        filter: num(formData.get("filter")),
        other: num(formData.get("other")),
        bag: num(formData.get("bag")),
        work: num(formData.get("work")),
        payDateIso: String(formData.get("payDate") ?? "") || null,
        payAmount: num(formData.get("payAmount")),
        remarks: String(formData.get("remarks") ?? "").trim() || null,
      },
      session.user.id,
    );
  } catch (e) {
    if (e instanceof PackagingError) {
      redirect(back(locale, { err: e.code === "bad_date" ? "date" : "qty" }));
    }
    throw e;
  }
  redirect(back(locale, { msg: "corrected" }));
}
