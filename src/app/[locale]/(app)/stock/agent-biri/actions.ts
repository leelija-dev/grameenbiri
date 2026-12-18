"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { parseNum } from "@/lib/format";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { StockError } from "@/server/stock/movements";
import {
  AssignmentError,
  createBiriAssignment,
  receiveBiriFromAgent,
} from "@/server/stock/assignments";
import { PackagingAgentError, createPackagingAgent } from "@/server/packaging-agents";

const BACK = "/stock/agent-biri";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref(BACK, locale)}${qs ? `?${qs}` : ""}`;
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
      case "bad_date":
        return "date";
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
  if (e instanceof PackagingAgentError) {
    return e.code === "dup" ? "dup" : "bad_input";
  }
  throw e;
}

/** Menu 2 step 1: finished biri handed back by a field agent → warehouse IN. */
export async function receiveBiriAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "stock.assign");
  const locale = await getLocale();

  const stockItemId = String(formData.get("stockItemId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const qty = num(formData.get("qty"));
  const agentName = String(formData.get("agentName") ?? "").trim() || null;
  const note = String(formData.get("note") ?? "").trim() || null;
  const dateRaw = String(formData.get("occurredAt") ?? "");

  if (!stockItemId || !warehouseId) redirect(back(locale, { err: "empty" }));

  try {
    await receiveBiriFromAgent({
      stockItemId,
      warehouseId,
      qty,
      agentName,
      note,
      occurredAtIso: dateRaw || null,
      enteredById: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapError(e) }));
  }
  redirect(back(locale, { msg: "received" }));
}

/** Menu 2 step 2: hand received biri to a packaging agent → warehouse OUT. */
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

  if (!packagingAgentId || !stockItemId || !warehouseId) {
    redirect(back(locale, { err: "empty" }));
  }

  try {
    await createBiriAssignment({
      packagingAgentId,
      stockItemId,
      warehouseId,
      qty,
      note,
      enteredById: session.user.id,
    });
  } catch (e) {
    redirect(back(locale, { err: mapError(e) }));
  }
  redirect(back(locale, { msg: "assigned" }));
}

/** Packaging-agent quick create, reachable from menus 2 and 3. */
export async function createPackagingAgentAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "agent.manage");
  const locale = await getLocale();
  // Both menus 2 and 3 host the create dialog, so the dialog says where to
  // come back to (never a free-form URL - only known stock paths).
  const returnTo = String(formData.get("returnTo") ?? "");
  const backTo = returnTo === "/stock/packaged" ? returnTo : BACK;

  try {
    await createPackagingAgent({
      code: String(formData.get("code") ?? ""),
      name: String(formData.get("name") ?? ""),
      phone: String(formData.get("phone") ?? "") || null,
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(`${localizeHref(backTo, locale)}?${new URLSearchParams({ err: mapError(e) })}`);
  }
  redirect(`${localizeHref(backTo, locale)}?${new URLSearchParams({ msg: "agentCreated" })}`);
}
