"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseNum } from "@/lib/format";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { StockError } from "@/server/stock/movements";
import {
  AssignmentError,
  createBiriAssignment,
} from "@/server/stock/assignments";

const BACK = "/stock/agent-biri";

/**
 * Where a save lands: the form's `returnTo` (its tab + filters, built by the
 * page so the user stays where they were), falling back to the bare menu -
 * same-origin absolute paths only, never scheme-relative or backslash.
 */
function backTo(formData: FormData, locale: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  const path = raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\") ? raw : BACK;
  return localizeHref(path, locale);
}

/** Append `?`/`&` params to an already-localised (possibly filtered) path. */
function withParams(base: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  if (!qs) return base;
  return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
}

function num(v: FormDataEntryValue | null): number {
  return parseNum(String(v ?? "").trim());
}

function mapError(e: unknown): string {
  if (e instanceof StockError) {
    switch (e.code) {
      case "insufficient":
        return "insufficient";
      case "no_path":
        return "no_path";
      case "bad_qty":
      case "empty":
        return "bad_qty";
      default:
        return "inactive";
    }
  }
  if (e instanceof AssignmentError) {
    switch (e.code) {
      case "missing":
        return "not_found";
      case "not_open":
        return "not_open";
      case "bad_item":
        return "inactive";
      default:
        return "bad_qty";
    }
  }
  throw e;
}

/** Menu 2: hand received biri to a packaging agent → warehouse OUT. */
export async function assignBiriAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.assign");
  const locale = await getLocale();

  const packagingAgentId = String(formData.get("packagingAgentId") ?? "");
  const stockItemId = String(formData.get("stockItemId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const qty = num(formData.get("qty"));
  const note = String(formData.get("note") ?? "").trim() || null;

  // The inflow this hand-over is booked against (optional, but when asked
  // for it has to be a REAL `biri_received` row - a stale or crafted id
  // would otherwise be stored as a dangling string with no FK behind it).
  const receivedMovementId = String(formData.get("receivedMovementId") ?? "").trim();
  if (receivedMovementId) {
    const received = await prisma.stockMovement.findFirst({
      where: { id: receivedMovementId, kind: "biri_received" },
      select: { id: true },
    });
    if (!received) {
      redirect(withParams(backTo(formData, locale), { err: "not_found" }));
    }
  }

  if (!packagingAgentId || !stockItemId || !warehouseId) {
    redirect(withParams(backTo(formData, locale), { err: "empty" }));
  }

  try {
    await createBiriAssignment({
      packagingAgentId,
      stockItemId,
      warehouseId,
      qty,
      receivedMovementId: receivedMovementId || null,
      note,
      enteredById: session.user.id,
    });
  } catch (e) {
    redirect(withParams(backTo(formData, locale), { err: mapError(e) }));
  }
  redirect(withParams(backTo(formData, locale), { msg: "assigned" }));
}
