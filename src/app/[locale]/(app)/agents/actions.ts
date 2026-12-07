"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { DispatchError, createDispatch, recordMaterialReturn } from "@/server/agents/dispatches";
import { SettlementError, settleAgent } from "@/server/agents/settlement";
import { StockError } from "@/server/stock/movements";

async function requireCtx(perm: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, perm);
  return session.user.id;
}

function mapErr(e: unknown): string {
  if (e instanceof DispatchError) {
    if (e.code === "already_returned") return "errAlreadyReturned";
    if (e.code === "bad_qty") return "errDispatchQty";
    return "errDispatchQty";
  }
  // The stock layer's own errors. Dispatching more than the warehouse holds
  // throws StockError("insufficient") from the atomic guard, and a return can
  // throw no_path/bad_qty - without this branch they escaped as a 500.
  if (e instanceof StockError) return "errDispatchQty";
  if (e instanceof SettlementError) {
    if (e.code === "not_closed") return "errNotClosed";
    if (e.code === "earlier_open") return "errEarlierOpen";
    if (e.code === "exists") return "errSettleExists";
    return "errNotClosed";
  }
  throw e;
}

export async function createDispatchAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.dispatch_write");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const stockItemId = String(formData.get("stockItemId") ?? "");
  const qty = parseNum(String(formData.get("qty")));
  const note = String(formData.get("note") ?? "").trim() || null;
  const back = localizeHref(`/agents/${agentId}`, locale);

  try {
    await createDispatch({ agentId, warehouseId, items: [{ stockItemId, qty }], note, actorId });
  } catch (e) {
    redirect(`${back}?err=${mapErr(e)}`);
  }
  redirect(`${back}?msg=dispatch`);
}

export async function recordReturnAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.dispatch_write");
  const locale = await getLocale();
  const dispatchId = String(formData.get("dispatchId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const stockItemId = String(formData.get("stockItemId") ?? "");
  const qty = parseNum(String(formData.get("qty")));
  const back = localizeHref(`/agents/${agentId}`, locale);

  try {
    await recordMaterialReturn({ dispatchId, stockItemId, qty, actorId });
  } catch (e) {
    redirect(`${back}?err=${mapErr(e)}`);
  }
  redirect(`${back}?msg=return`);
}

export async function settleAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.settlement_write");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const weekStart = String(formData.get("weekStart") ?? "");
  const back = localizeHref(`/agents/${agentId}`, locale);

  try {
    await settleAgent(agentId, weekStart, actorId);
  } catch (e) {
    redirect(`${back}?err=${mapErr(e)}&week=${weekStart}`);
  }
  redirect(`${back}?msg=settled&week=${weekStart}`);
}
