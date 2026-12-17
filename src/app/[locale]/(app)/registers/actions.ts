"use server";

import { redirect } from "next/navigation";
import { parseNum } from "@/lib/format";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission, hasPermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { BookError, createBook, assignBook } from "@/server/registers/books";
import { AgentError, createAgent } from "@/server/agents";
import {
  RecordError,
  addRecordMovement,
  addRecordPayment,
  closeRecord,
  createRecord,
  openWeekForAgent,
  reopenRecord,
  saveDailyEntries,
  saveRecordFinal,
} from "@/server/registers/records";

async function ctx() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const canAssign = await hasPermission(session.user.id, "register.assign_books");
  return { userId: session.user.id, canAssign };
}

function back(locale: string, path: string, params: Record<string, string> = {}): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref(path, locale)}${qs ? `?${qs}` : ""}`;
}

/**
 * Where a save lands. The caller says: the agent page posts its own URL, the
 * register sheet posts its own. Same-origin absolute paths only - never
 * scheme-relative (`//evil`) or backslash - and anything else falls back to
 * the book path the sheet has always used.
 */
function returnPath(formData: FormData, fallback: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\")) return raw;
  return fallback;
}

function mapErr(e: unknown): string {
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
  if (e instanceof BookError) return e.code === "duplicate" ? "book_dup" : "book_code";
  if (e instanceof AgentError) return e.code === "duplicate" ? "agent_dup" : "bad_qty";
  throw e;
}

// ---------------------------------------------------------------------------
// Books & agents
// ---------------------------------------------------------------------------

export async function createBookAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.assign_books");
  const locale = await getLocale();
  const code = String(formData.get("code") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const staffAccountId = String(formData.get("staffAccountId") ?? "") || null;
  if (!code || !name) redirect(back(locale, "/registers", { err: "book_code" }));
  try {
    await createBook({ code, name, staffAccountId }, c.userId);
  } catch (e) {
    redirect(back(locale, "/registers", { err: mapErr(e) }));
  }
  redirect(back(locale, "/registers", { msg: "book_created" }));
}

export async function assignBookAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.assign_books");
  const locale = await getLocale();
  const id = String(formData.get("id") ?? "");
  const staffAccountId = String(formData.get("staffAccountId") ?? "") || null;
  if (!id) redirect(back(locale, "/registers", { err: "book_code" }));
  try {
    await assignBook(id, staffAccountId, c.userId);
  } catch (e) {
    redirect(back(locale, "/registers", { err: mapErr(e) }));
  }
  redirect(back(locale, "/registers", { msg: "book_assigned" }));
}

export async function createAgentAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "agent.manage");
  const locale = await getLocale();
  const code = String(formData.get("code") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim() || null;
  const payPerBiri = parseNum(String(formData.get("payPerBiri")));
  const materialIds = formData.getAll("materials").map(String);
  if (!code || !name || Number.isNaN(payPerBiri)) {
    redirect(back(locale, "/registers", { err: "bad_qty" }));
  }
  try {
    await createAgent({ code, name, phone, address, payPerBiri, materialIds }, c.userId);
  } catch (e) {
    redirect(back(locale, "/registers", { err: mapErr(e) }));
  }
  redirect(back(locale, "/registers", { msg: "agent_created" }));
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export async function createRecordAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.entry");
  const locale = await getLocale();
  const bookId = String(formData.get("bookId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const weekStartIso = String(formData.get("weekStart") ?? "");
  const bookPath = `/registers/${bookId}`;
  try {
    const record = await createRecord({ bookId, agentId, weekStartIso }, c);
    redirect(back(locale, `${bookPath}/${record.id}`, { msg: "record_created" }));
  } catch (e) {
    redirect(back(locale, bookPath, { err: mapErr(e) }));
  }
}

/**
 * The agent page's "open this week": same lifecycle and জের carry-forward as
 * the book flow, but no book is involved.
 */
export async function openWeekAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.entry");
  const locale = await getLocale();
  const agentId = String(formData.get("agentId") ?? "");
  const weekStartIso = String(formData.get("weekStart") ?? "");
  const agentPath = `/agents/${agentId}`;

  let opened: Awaited<ReturnType<typeof openWeekForAgent>> | null = null;
  try {
    opened = await openWeekForAgent({ agentId, weekStartIso }, c);
  } catch (e) {
    redirect(back(locale, agentPath, { err: mapErr(e) }));
  }
  redirect(
    back(locale, agentPath, {
      // Land on the NORMALISED week (Monday), not whatever date was posted.
      week: opened ? opened.weekStart.toISOString().slice(0, 10) : weekStartIso,
      msg: "record_created",
    }),
  );
}

export async function saveEntriesAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const bookId = String(formData.get("bookId") ?? "");
  const path = returnPath(formData, `/registers/${bookId}/${recordId}`);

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
  if (rows.length === 0) redirect(back(locale, path, { err: "bad_qty" }));

  try {
    await saveDailyEntries(recordId, rows, c);
  } catch (e) {
    redirect(back(locale, path, { err: mapErr(e) }));
  }
  redirect(back(locale, path, { msg: "entries" }));
}

export async function addMovementAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const bookId = String(formData.get("bookId") ?? "");
  const path = returnPath(formData, `/registers/${bookId}/${recordId}`);
  try {
    await addRecordMovement(
      recordId,
      {
        kind: String(formData.get("kind") ?? ""),
        stockItemId: String(formData.get("stockItemId") ?? ""),
        qty: parseNum(String(formData.get("qty"))),
        note: String(formData.get("note") ?? "").trim() || null,
      },
      c,
    );
  } catch (e) {
    redirect(back(locale, path, { err: mapErr(e) }));
  }
  redirect(back(locale, path, { msg: "movement" }));
}

export async function addPaymentAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const bookId = String(formData.get("bookId") ?? "");
  const path = returnPath(formData, `/registers/${bookId}/${recordId}`);
  try {
    await addRecordPayment(
      recordId,
      {
        kind: String(formData.get("kind") ?? ""),
        amount: parseNum(String(formData.get("amount"))),
        paidOnIso: String(formData.get("paidOn") ?? "") || undefined,
        note: String(formData.get("note") ?? "").trim() || null,
      },
      c,
    );
  } catch (e) {
    redirect(back(locale, path, { err: mapErr(e) }));
  }
  redirect(back(locale, path, { msg: "payment" }));
}

export async function saveFinalAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.entry");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const bookId = String(formData.get("bookId") ?? "");
  const path = returnPath(formData, `/registers/${bookId}/${recordId}`);
  try {
    await saveRecordFinal(recordId, c);
  } catch (e) {
    redirect(back(locale, path, { err: mapErr(e) }));
  }
  redirect(back(locale, path, { msg: "final" }));
}

export async function closeRecordAction(formData: FormData): Promise<void> {
  const c = await ctx();
  await requirePermission(c.userId, "register.close");
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const bookId = String(formData.get("bookId") ?? "");
  const path = returnPath(formData, `/registers/${bookId}/${recordId}`);
  try {
    await closeRecord(recordId, c);
  } catch (e) {
    redirect(back(locale, path, { err: mapErr(e) }));
  }
  redirect(back(locale, path, { msg: "closed" }));
}

export async function reopenRecordAction(formData: FormData): Promise<void> {
  const c = await ctx(); // reopenRecord itself enforces canAssign
  const locale = await getLocale();
  const recordId = String(formData.get("recordId") ?? "");
  const bookId = String(formData.get("bookId") ?? "");
  const path = returnPath(formData, `/registers/${bookId}/${recordId}`);
  try {
    await reopenRecord(recordId, c);
  } catch (e) {
    redirect(back(locale, path, { err: mapErr(e) }));
  }
  redirect(back(locale, path, { msg: "reopened" }));
}
