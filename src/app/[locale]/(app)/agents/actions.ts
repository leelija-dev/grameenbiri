"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { SettlementError, settleAgent } from "@/server/agents/settlement";
import { StockError } from "@/server/stock/movements";
import { AgentError, createAgent, updateAgent } from "@/server/agents";
import {
  RecordError,
  addRecordMovement,
  addRecordPayment,
  deleteRecordEntry,
  deleteRecordMovement,
  deleteRecordPayment,
  recordForDate,
  saveDayEntry,
  updateRecordMovement,
  updateRecordPayment,
} from "@/server/registers/records";

async function requireCtx(perm: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, perm);
  return session.user.id;
}

function mapErr(e: unknown): string {
  // The stock layer's own errors: an insufficient balance trips the atomic
  // oversell guard, and a bad qty/no conversion path fails validation.
  if (e instanceof StockError) return e.code === "insufficient" ? "insufficient" : "bad_qty";
  if (e instanceof SettlementError) {
    return e.code === "exists" ? "errSettleExists" : "errAgentMissing";
  }
  // The week's own errors (rehomed from registers/actions.ts).
  if (e instanceof RecordError) {
    const map: Record<string, string> = {
      exists: "record_exists",
      forbidden: "forbidden",
      bad_date: "bad_date",
      bad_qty: "bad_qty",
      not_found: "not_found",
      entry_exists: "entry_exists",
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

export async function settleAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.settlement_write");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const weekStart = String(formData.get("weekStart") ?? "");
  // The settle button lives on the agent report now: land back on the same
  // filtered view (the block that posted it), with the outcome banner.
  const from = String(formData.get("from") ?? "") || weekStart;
  const to = String(formData.get("to") ?? "") || weekStart;
  const base = new URLSearchParams({ agentId, from, to });
  const back = localizeHref("/agent-report", locale);

  try {
    await settleAgent(agentId, weekStart, actorId);
  } catch (e) {
    redirect(`${back}?${base.toString()}&err=${mapErr(e)}`);
  }
  redirect(`${back}?${base.toString()}&msg=settled`);
}

// ---------------------------------------------------------------------------
// Agent catalog (rehomed from registers/actions.ts - no book involved)
// ---------------------------------------------------------------------------

export async function createAgentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("agent.manage");
  const locale = await getLocale();
  const to = "/agents";
  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim() || null;
  const payPerBiri = parseNum(String(formData.get("payPerBiri")));

  if (!name || Number.isNaN(payPerBiri)) redirect(withParams(to, locale, { err: "bad_qty" }));
  try {
    // No `code` (the service mints the next free `AG-###`) and no material
    // list: the dialog no longer collects one, so an agent starts unassigned
    // and the footer/estimate fall back to every active raw with a rate.
    await createAgent({ name, phone, address, payPerBiri, materialIds: [] }, actorId);
  } catch (e) {
    redirect(withParams(to, locale, { err: mapErr(e) }));
  }
  redirect(withParams(to, locale, { msg: "agent_created" }));
}

/**
 * Edit an agent's basic data - the scalars the create form collects, minus
 * the generated `code` (immutable handle). Lands back on whoever posted it:
 * the list dialog posts `/agents`, the statement header posts `/agents/[id]`.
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
// The single-day entry forms (client request 2026-12-21): one day per save,
// the date resolves its own week, and the redirect target is whatever the
// form posts as `returnTo` (the agent page's current tab + filters).
// ---------------------------------------------------------------------------

/**
 * Form text -> number: a BLANK field means 0 (the old sheet treated an empty
 * cell as nothing produced), while anything unparseable stays NaN so the
 * service rejects it instead of silently writing zero.
 */
function formNum(raw: unknown): number {
  const text = String(raw ?? "").trim();
  return text === "" ? 0 : parseNum(text);
}

/** Today as YYYY-MM-DD (UTC, the same clock every date field here uses). */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function saveEntriesAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  const dateIso = String(formData.get("date") ?? "").trim();
  const net = formNum(formData.get("net"));
  const scrap = formNum(formData.get("scrap"));
  const note = String(formData.get("note") ?? "").trim() || null;
  // Present only in edit mode: the row the form was prefilled from.
  const entryId = String(formData.get("entryId") ?? "").trim() || null;

  // Finished-biri target: the section's pickers. Absent (no finished item
  // configured yet) = save the sheet only, with a hint in the UI.
  const warehouseId = String(formData.get("warehouseId") ?? "");
  const biriItemId = String(formData.get("biriItemId") ?? "");
  const stock = warehouseId && biriItemId ? { warehouseId, biriItemId } : undefined;

  try {
    await saveDayEntry(
      { agentId, dateIso, net, scrap, note, entryId },
      { userId: actorId },
      stock,
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "entries" }));
}

/** Delete one saved day (the history row's Delete button). */
export async function deleteEntryAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);
  const entryId = String(formData.get("entryId") ?? "");

  try {
    await deleteRecordEntry(entryId, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "entry_deleted" }));
}

export async function addMovementAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  // The form's date (defaults to today): it picks BOTH the report's day row
  // and the week record the row lives on - resolved (and created on first
  // use) below. Validated first so a bad qty never leaves an empty week.
  const occurredAtIso =
    String(formData.get("occurredAt") ?? "").trim() || todayIso();
  const qty = formNum(formData.get("qty"));
  if (!Number.isFinite(qty) || qty <= 0) {
    redirect(withParams(path, locale, { err: "bad_qty" }));
  }

  try {
    const record = await recordForDate({ agentId, dateIso: occurredAtIso }, { userId: actorId });
    await addRecordMovement(
      record.id,
      {
        // No kind picker in the UI: every hand-entered row is a give-out.
        kind: "given",
        stockItemId: String(formData.get("stockItemId") ?? ""),
        qty,
        note: String(formData.get("note") ?? "").trim() || null,
        warehouseId: String(formData.get("warehouseId") ?? "") || null,
        occurredAtIso,
      },
      { userId: actorId },
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "movement" }));
}

/** Edit a saved movement row: qty delta posts as a compensating movement. */
export async function updateMovementAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const movementId = String(formData.get("movementId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await updateRecordMovement(
      movementId,
      {
        qty: parseNum(String(formData.get("qty"))),
        note: String(formData.get("note") ?? "").trim() || null,
      },
      { userId: actorId },
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "movement_updated" }));
}

/** Delete a saved movement row: its stock movements are reversed first. */
export async function deleteMovementAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const movementId = String(formData.get("movementId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  try {
    await deleteRecordMovement(movementId, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "movement_deleted" }));
}

export async function addPaymentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);

  // The form's date (defaults to today) picks the day AND its week record -
  // validated before the week is resolved so a bad row creates nothing.
  const paidOnIso = String(formData.get("paidOn") ?? "").trim() || todayIso();
  const amount = formNum(formData.get("amount"));
  const kind = String(formData.get("kind") ?? "");
  if (!Number.isFinite(amount) || amount <= 0) {
    redirect(withParams(path, locale, { err: "bad_qty" }));
  }
  if (!["pre_adv", "advance", "payment", "a_c_pay"].includes(kind)) {
    redirect(withParams(path, locale, { err: "bad_qty" }));
  }

  try {
    const record = await recordForDate({ agentId, dateIso: paidOnIso }, { userId: actorId });
    await addRecordPayment(
      record.id,
      {
        kind,
        amount,
        paidOnIso,
        note: String(formData.get("note") ?? "").trim() || null,
      },
      { userId: actorId },
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "payment" }));
}

/** Edit a saved payment (the history row's Edit -> prefilled top form). */
export async function updatePaymentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);
  const paymentId = String(formData.get("paymentId") ?? "");

  try {
    await updateRecordPayment(
      paymentId,
      {
        kind: String(formData.get("kind") ?? ""),
        amount: formNum(formData.get("amount")),
        paidOnIso: String(formData.get("paidOn") ?? "").trim() || null,
        note: String(formData.get("note") ?? "").trim() || null,
      },
      { userId: actorId },
    );
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "payment_updated" }));
}

/** Delete a saved payment (the history row's Delete button). */
export async function deletePaymentAction(formData: FormData): Promise<void> {
  const actorId = await requireCtx("register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const path = returnPath(formData, `/agents/${agentId}`);
  const paymentId = String(formData.get("paymentId") ?? "");

  try {
    await deleteRecordPayment(paymentId, { userId: actorId });
  } catch (e) {
    redirect(withParams(path, locale, { err: mapErr(e) }));
  }
  redirect(withParams(path, locale, { msg: "payment_deleted" }));
}
