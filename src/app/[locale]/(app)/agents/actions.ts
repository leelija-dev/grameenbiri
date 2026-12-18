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
import { AgentError, createAgent, updateAgent } from "@/server/agents";
import {
  RecordError,
  addRecordMovement,
  addRecordPayment,
  closeRecord,
  openWeekForAgent,
  reopenRecord,
  saveDailyEntries,
  saveRecordFinal,
} from "@/server/registers/records";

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
  // The week's own lifecycle (rehomed from registers/actions.ts).
  if (e instanceof RecordError) {
    const map: Record<string, string> = {
      exists: "record_exists",
      forbidden: "forbidden",
      final: "final",
      closed: "closed",
      not_final: "not_final",
      no_entries: "no_entries",
      bad_date: "bad_date",
      bad_qty: "bad_qty",
      not_found: "not_found",
    };
    return map[e.code] ?? "not_found";
  }
  if (e instanceof AgentError) {
    if (e.code === "duplicate") return "agent_dup";
    if (e.code === "missing") return "agent_missing";
    return "bad_qty";
  }
  throw e;
}

/**
 * Append params to an already-localised path that may carry its own query
 * (`/agents/x?week=...` + `msg=entries` -> `...?week=...&msg=entries`).
 */
function withParams(path: string, locale: string, params: Record<string, string>): string {
  const url = localizeHref(path, locale);
  const search = new URLSearchParams(params).toString();
  if (!search) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${search}`;
}

/**
 * Where a save lands: the caller says (the agent page posts its own URL).
 * Same-origin absolute paths only - never scheme-relative or backslash -
 * anything else falls back to the agent page.
 */
function returnPath(formData: FormData, fallback: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\")) return raw;
  return fallback;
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

// ---------------------------------------------------------------------------
// Agent catalog (rehomed from registers/actions.ts - no book involved)
// ---------------------------------------------------------------------------

export async function createAgentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.manage");
  const locale = await getLocale();
  const to = "/agents";
  const code = String(formData.get("code") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim() || null;
  const payPerBiri = parseNum(String(formData.get("payPerBiri")));
  const materialIds = formData.getAll("materials").map(String);

  if (!code || !name || Number.isNaN(payPerBiri)) redirect(withParams(to, locale, { err: "bad_qty" }));
  try {
    await createAgent({ code, name, phone, address, payPerBiri, materialIds }, actorId);
  } catch (e) {
    redirect(withParams(to, locale, { err: mapErr(e) }));
  }
  redirect(withParams(to, locale, { msg: "agent_created" }));
}

/**
 * Edit the basic data collected at creation (code + materials are creation-
 * only). Lands back on whoever posted it: the list dialog posts `/agents`,
 * the statement header posts `/agents/[id]`.
 */
export async function updateAgentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.manage");
  const locale = await getLocale();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim() || null;
  const payPerBiri = parseNum(String(formData.get("payPerBiri")));
  const back = returnPath(formData, "/agents");

  if (!id || !name || Number.isNaN(payPerBiri)) {
    redirect(withParams(back, locale, { err: "bad_qty" }));
  }
  try {
    await updateAgent({ id, name, phone, address, payPerBiri }, actorId);
  } catch (e) {
    redirect(withParams(back, locale, { err: mapErr(e) }));
  }
  redirect(withParams(back, locale, { msg: "agent_updated" }));
}

// ---------------------------------------------------------------------------
// The week's entry: open it, fill it, lock it (rehomed from the register
// sheet - the redirect target is whatever the form posts as `returnTo`).
// ---------------------------------------------------------------------------

export async function openWeekAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const weekStartIso = String(formData.get("weekStart") ?? "");
  const to = `/agents/${agentId}`;

  let opened: Awaited<ReturnType<typeof openWeekForAgent>> | null = null;
  try {
    opened = await openWeekForAgent({ agentId, weekStartIso }, { userId: actorId });
  } catch (e) {
    redirect(withParams(to, locale, { err: mapErr(e) }));
  }
  redirect(
    withParams(to, locale, {
      // Land on the NORMALISED week (Monday), not whatever date was posted.
      week: opened ? opened.weekStart.toISOString().slice(0, 10) : weekStartIso,
      msg: "record_created",
    }),
  );
}

export async function saveEntriesAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  const dates = formData.getAll("date").map(String);
  const nets = formData.getAll("net").map((v) => parseNum(String(v)));
  const scraps = formData.getAll("scrap").map((v) => parseNum(String(v)));
  const notes = formData.getAll("note").map((v) => String(v ?? "").trim() || null);
  // All 7 rows arrive prefilled: >0 saves (upsert), 0/0 clears a saved entry
  // - unless the row carries a note, which is kept (Excel's remark-only days).
  const rows = dates.map((dateIso, i) => ({
    dateIso,
    net: Number.isFinite(nets[i]) ? nets[i] : 0,
    scrap: Number.isFinite(scraps[i]) ? scraps[i] : 0,
    note: notes[i] ?? null,
  }));
  if (rows.length === 0) redirect(withParams(path, locale, { err: "bad_qty" }));

  try {
    await saveDailyEntries(recordId, rows, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "entries" }));
}

export async function addMovementAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await addRecordMovement(
      recordId,
      {
        kind: String(formData.get("kind") ?? ""),
        stockItemId: String(formData.get("stockItemId") ?? ""),
        qty: parseNum(String(formData.get("qty"))),
        note: String(formData.get("note") ?? "").trim() || null,
      },
      { userId: actorId },
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "movement" }));
}

export async function addPaymentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await addRecordPayment(
      recordId,
      {
        kind: String(formData.get("kind") ?? ""),
        amount: parseNum(String(formData.get("amount"))),
        paidOnIso: String(formData.get("paidOn") ?? "") || undefined,
        note: String(formData.get("note") ?? "").trim() || null,
      },
      { userId: actorId },
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "payment" }));
}

export async function saveFinalAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await saveRecordFinal(recordId, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "final" }));
}

export async function closeRecordAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.close");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await closeRecord(recordId, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "closed" }));
}

export async function reopenRecordAction(formData: FormData): Promise<void> {
  // Reopening a closed week is an admin correction: `register.assign_books`
  // is gone with the books, so `data.correct` (admin-only) is the gate now.
  const actorId = await requireCtx("data.correct");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await reopenRecord(recordId, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "reopened" }));
}
