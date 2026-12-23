import { Badge } from "@/components";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { entryStockTarget } from "@/server/registers/records";
import { expectedBiriForAgents } from "@/server/agents/expected";
import {
  listAgentEntries,
  listAgentMovements,
  listAgentPayments,
} from "@/server/registers/history";

import { AgentDialog } from "../agent-dialog";
import { DailyEntryForm, type EditEntry } from "@/components/agent-week/daily-entry-form";
import { AddMovementForm, type EditMovement } from "@/components/agent-week/add-movement-form";
import { AddPaymentForm, type EditPayment } from "@/components/agent-week/add-payment-form";
import { EntriesHistory } from "@/components/agent-week/entries-history";
import { MovementsHistory } from "@/components/agent-week/movements-history";
import { PaymentsHistory } from "@/components/agent-week/payments-history";
import { HistoryFilters } from "@/components/agent-week/history-filters";

export const metadata = { robots: { index: false, follow: false } };

/**
 * THE agent workspace: RAW DATA ENTRY (client request 2026-12-19),
 * restructured around one-day-at-a-time entry (client request 2026-12-21).
 * Three tabs - Daily entries, Raw material given, Payments - and every tab
 * is the same three blocks, top to bottom:
 *
 *   1. a filter bar - date range + free text, "the filter range or all"
 *      (default: all), URL-synced like /payments;
 *   2. ONE form - adds a single day; `?edit=<row>` prefills it from a
 *      history row with Save / Delete / Cancel;
 *   3. the history - everything ever entered for this agent, newest first,
 *      25 per page, a table from `md` up and a card per row below.
 *
 * The week strip, the "open week" step and the Sl. card are GONE: every
 * form posts a DATE, and the server resolves that date's week record
 * (creating it on first use) - so any day can be entered at any time, and
 * each history row still shows which sheet (Sl. No.) it sits on. Nothing is
 * computed here either: every visual lives on /agent-report, except the
 * LIVE "Expected finished product" readout beside the Net and Scrap fields -
 * its baseline comes from `expected.ts`, the very source the /agents column
 * uses, so the two can never disagree.
 *
 * Tabs, filters, pager and the edit target all live in the URL, so refresh,
 * back-button and shared links land on exactly the same view - server
 * rendered; only the entry form hydrates, for that live readout. `register.read`
 * sees it all; writes need `register.entry` (the week's own gate, per PLAN §6).
 *
 * Banners: messages come from two namespaces - this page's own actions
 * (Agents) and the entry actions (Registers) - so each is mapped with its
 * namespace rather than guessed at render time.
 */

type Ns = "agents" | "registers";
const MSG: Record<string, { ns: Ns; key: string }> = {
  entries: { ns: "registers", key: "entriesSaved" },
  entry_deleted: { ns: "registers", key: "entryDeleted" },
  movement: { ns: "registers", key: "movementAdded" },
  movement_updated: { ns: "registers", key: "movementUpdated" },
  movement_deleted: { ns: "registers", key: "movementDeleted" },
  payment: { ns: "registers", key: "paymentAdded" },
  payment_updated: { ns: "registers", key: "paymentUpdated" },
  payment_deleted: { ns: "registers", key: "paymentDeleted" },
  agent_updated: { ns: "agents", key: "agentUpdated" },
};
const ERR: Record<string, { ns: Ns; key: string }> = {
  bad_date: { ns: "registers", key: "errBadDate" },
  bad_qty: { ns: "registers", key: "errQty" },
  insufficient: { ns: "registers", key: "errInsufficient" },
  forbidden: { ns: "registers", key: "errForbidden" },
  not_found: { ns: "registers", key: "errNotFound" },
  record_exists: { ns: "registers", key: "errRecordExists" },
  entry_exists: { ns: "registers", key: "errEntryExists" },
  agent_missing: { ns: "agents", key: "errAgentMissing" },
};

const TABS = ["entries", "materials", "payments"] as const;
type Tab = (typeof TABS)[number];

/** Each tab pages independently, so its number never fights another's. */
const PAGE_KEY: Record<Tab, string> = { entries: "epage", materials: "mpage", payments: "ppage" };

const PAY_KINDS = ["pre_adv", "advance", "payment", "a_c_pay"] as const;

type Search = {
  tab?: string;
  edit?: string;
  from?: string;
  to?: string;
  q?: string;
  kind?: string;
  epage?: string;
  mpage?: string;
  ppage?: string;
  msg?: string;
  err?: string;
};

/** "YYYY-MM-DD" from a date input, or null when absent/garbage. */
function day(iso: string | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export default async function AgentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  await requirePagePermission("agent.read");

  const t = await getTranslations("Agents");
  const tr = await getTranslations("Registers");
  const { id } = await params;
  const sp = await searchParams;
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canEntry, canView, canManage] = await Promise.all([
    hasPermission(userId, "register.entry"),
    // The entry sheet is register data: agents are visible to anyone with
    // agent.read, but the sheet keeps its own gate (admin toggles it per
    // user, exactly as PLAN §6 specified for agent handlers).
    hasPermission(userId, "register.read"),
    // Editing the agent's basic data is the same gate as creating one.
    hasPermission(userId, "agent.manage"),
  ]);

  const agent = await prisma.agent.findFirst({
    where: { id, deletedAt: null },
    include: {
      materials: { include: { stockItem: { select: { id: true, code: true, nameEn: true } } } },
    },
  });
  if (!agent) redirect("/agents");

  // --- the URL: tab + filters + that tab's pager + the row being edited ---
  const tab: Tab = sp.tab === "materials" || sp.tab === "payments" ? sp.tab : "entries";
  const q = sp.q?.trim() || undefined;
  const fromIso = day(sp.from) ? sp.from : undefined;
  const toIso = day(sp.to) ? sp.to : undefined;
  const from = fromIso ? new Date(fromIso) : undefined;
  const to = toIso ? new Date(toIso) : undefined;
  const kind =
    sp.kind && (PAY_KINDS as readonly string[]).includes(sp.kind) ? sp.kind : undefined;
  const page = pageNum(sp, PAGE_KEY[tab]);
  const editId = sp.edit?.trim() || null;

  /**
   * This page's URL. Filters ride along everywhere (so switching tabs never
   * loses a search); the pager only survives a save on its OWN tab; `edit`
   * is never carried - Save and Cancel both land on `returnTo`, which drops
   * it. The entries tab is the default, so its param is omitted.
   */
  function hrefFor(target: Tab, opts: { keepPage?: boolean; dropFilters?: boolean } = {}) {
    const p = new URLSearchParams();
    if (!opts.dropFilters) {
      if (fromIso) p.set("from", fromIso);
      if (toIso) p.set("to", toIso);
      if (q) p.set("q", q);
      if (kind) p.set("kind", kind);
    }
    if (target !== "entries") p.set("tab", target);
    if (opts.keepPage && target === tab && page > 1) p.set(PAGE_KEY[target], String(page));
    const qs = p.toString();
    return `/agents/${id}${qs ? `?${qs}` : ""}`;
  }
  const returnTo = hrefFor(tab, { keepPage: true });
  const clearHref = hrefFor(tab, { dropFilters: true });

  // --- only what the active tab needs ------------------------------------
  const pageArgs = { skip: skipFor(page), take: PAGE_SIZE };
  const filters = { from, to, q };
  const wantList = canView; // reading history is the sheet's own gate

  const [
    entries,
    movements,
    payments,
    editEntryRow,
    editMovementRow,
    editPaymentRow,
    warehouses,
    items,
    biriItems,
    expectedNow,
  ] = await Promise.all([
    tab === "entries" && wantList
      ? listAgentEntries(id, { ...filters, ...pageArgs })
      : Promise.resolve(null),
    tab === "materials" && wantList
      ? listAgentMovements(id, { ...filters, ...pageArgs })
      : Promise.resolve(null),
    tab === "payments" && wantList
      ? listAgentPayments(id, { ...filters, kind, ...pageArgs })
      : Promise.resolve(null),
    // `?edit=` is scoped to THIS agent: a foreign id simply never matches,
    // so a crafted link can't prefill (and then save) another agent's row.
    tab === "entries" && wantList && editId
      ? prisma.registerDailyEntry.findFirst({
          where: { id: editId, weeklyRecord: { agentId: id } },
        })
      : Promise.resolve(null),
    tab === "materials" && wantList && editId
      ? prisma.recordMovement.findFirst({
          where: { id: editId, weeklyRecord: { agentId: id } },
        })
      : Promise.resolve(null),
    tab === "payments" && wantList && editId
      ? prisma.recordPayment.findFirst({
          where: { id: editId, weeklyRecord: { agentId: id } },
        })
      : Promise.resolve(null),
    // The entries form always renders (disabled for viewers), pickers
    // included; the movement form only exists for writers.
    tab === "entries" || (tab === "materials" && canEntry)
      ? prisma.warehouse.findMany({
          where: { isActive: true },
          orderBy: { code: "asc" },
          select: { id: true, code: true },
        })
      : Promise.resolve([]),
    tab === "materials" && canEntry
      ? prisma.stockItem.findMany({
          where: { deletedAt: null, isActive: true },
          orderBy: { code: "asc" },
          select: { id: true, code: true, nameEn: true },
        })
      : Promise.resolve([]),
    // Where a day's output lands: the finished biri items only.
    tab === "entries"
      ? prisma.stockItem.findMany({
          where: { deletedAt: null, isActive: true, kind: "finished" },
          orderBy: { code: "asc" },
          select: { id: true, code: true },
        })
      : Promise.resolve([]),
    // The entries form's LIVE "Expected finished product" readout: the same
    // cumulative baseline the /agents column shows, for this one agent (the
    // three bulk queries in expected.ts, scoped to [id]). Same gate as the
    // form itself, which only exists for a sheet reader.
    tab === "entries" && wantList
      ? expectedBiriForAgents([id]).then((m) => m.get(id) ?? null)
      : Promise.resolve(null),
  ]);

  // --- edit prefills ------------------------------------------------------
  let editEntry: EditEntry | null = null;
  if (editEntryRow) {
    // The row's OWN stock target, so a correction posts its delta to the
    // same warehouse/item instead of splitting the entry across two.
    const target = await entryStockTarget(editEntryRow.id);
    editEntry = {
      entryId: editEntryRow.id,
      dateIso: editEntryRow.entryDate.toISOString().slice(0, 10),
      net: Number(editEntryRow.netQty),
      scrap: Number(editEntryRow.scrapQty),
      note: editEntryRow.note,
      warehouseId: target?.warehouseId ?? null,
      biriItemId: target?.biriItemId ?? null,
    };
  }
  let editMovement: EditMovement | null = null;
  if (editMovementRow) {
    // The warehouse the ORIGINAL outflow left from (the form shows it but
    // locks it: corrections only adjust qty/note, never the hand-over).
    const origin = await prisma.stockMovement.findFirst({
      where: { refType: "record_movement", refId: editMovementRow.id },
      select: { warehouseId: true },
    });
    editMovement = {
      movementId: editMovementRow.id,
      occurredAtIso: editMovementRow.occurredAt.toISOString().slice(0, 10),
      stockItemId: editMovementRow.stockItemId,
      warehouseId: origin?.warehouseId ?? null,
      qty: Number(editMovementRow.quantity),
      note: editMovementRow.note,
    };
  }
  const editPayment: EditPayment | null = editPaymentRow
    ? {
        paymentId: editPaymentRow.id,
        kind: editPaymentRow.kind,
        amount: Number(editPaymentRow.amount),
        paidOnIso: editPaymentRow.paidOn.toISOString().slice(0, 10),
        note: editPaymentRow.note,
      }
    : null;

  // --- banners ------------------------------------------------------------
  const msgEntry = sp.msg ? MSG[sp.msg] : null;
  const errEntry = sp.err ? ERR[sp.err] : null;
  const msgText = msgEntry
    ? msgEntry.ns === "agents"
      ? t(msgEntry.key as never)
      : tr(msgEntry.key as never)
    : null;
  const errText = errEntry
    ? errEntry.ns === "agents"
      ? t(errEntry.key as never)
      : tr(errEntry.key as never)
    : null;

  // --- labels (one place, tabs and lists share them) ----------------------
  const tabLabels: Record<Tab, string> = {
    entries: tr("dailyEntries"),
    materials: tr("tabMaterials"),
    payments: tr("paymentsSec"),
  };
  const filterLabels = {
    from: tr("filterFrom"),
    to: tr("filterTo"),
    search: tr("filterSearch"),
    placeholder: tr("searchPlaceholder"),
    kind: tr("fieldKind"),
    all: tr("filterAll"),
    apply: tr("filterApply"),
    clear: tr("filterClear"),
  };
  const rowLabels = {
    edit: tr("edit"),
    delete: tr("delete"),
    actions: tr("colActions"),
    sheet: tr("colSheet"),
  };

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <Link href="/agents" className="text-sm text-muted-foreground hover:underline">
          ← {t("agentsTitle")}
        </Link>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            {agent.name}{" "}
            <span className="font-mono text-base text-muted-foreground">({agent.code})</span>
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {/* The visuals live on the report page - this link is the bridge. */}
            <Link
              href={`/agent-report?agentId=${id}`}
              className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm font-medium hover:border-primary/50"
            >
              {t("viewReport")}
            </Link>
            {canManage ? (
              <AgentDialog
                agent={{
                  id: agent.id,
                  name: agent.name,
                  phone: agent.phone,
                  address: agent.address,
                  payPerBiri: Number(agent.payPerBiri),
                }}
                returnTo={`/agents/${agent.id}`}
              />
            ) : null}
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>
            {t("payRate")}: <span className="font-mono text-foreground">{Number(agent.payPerBiri)}</span>
          </span>
          {agent.address ? <span>{agent.address}</span> : null}
          {agent.phone ? <span className="font-mono">{agent.phone}</span> : null}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {agent.materials.map((m) => (
            <Badge key={m.stockItemId} variant="secondary">
              {m.stockItem.code}
            </Badge>
          ))}
        </div>
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {canView ? (
        <>
          {/* Tabs: one entry type at a time, straight from the URL */}
          <div
            role="tablist"
            className="flex flex-wrap gap-1 rounded-2xl border border-border bg-card p-1"
          >
            {TABS.map((tb) => (
              <Link
                key={tb}
                role="tab"
                aria-selected={tab === tb}
                href={hrefFor(tb)}
                className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                  tab === tb
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tabLabels[tb]}
              </Link>
            ))}
          </div>

          {tab === "entries" ? (
            <>
              <section className="rounded-2xl border border-border bg-card">
                <DailyEntryForm
                  // Client-side ?edit= swaps the prefilled row WITHOUT
                  // remounting (same React rule the date input's key works
                  // around); the key re-seeds the controlled Net field and
                  // its live readout from the new edit target.
                  key={editEntry ? `edit-${editEntry.entryId}` : "new"}
                  agentId={id}
                  returnTo={returnTo}
                  edit={editEntry}
                  canEdit={canEntry}
                  warehouses={warehouses}
                  biriItems={biriItems}
                  expected={expectedNow}
                  labels={{
                    date: tr("colDate"),
                    net: tr("colNet"),
                    expected: t("colExpectedFinished"),
                    scrap: tr("colScrap"),
                    note: tr("fieldNote"),
                    save: tr("save"),
                    saveEntry: tr("saveEntry"),
                    delete: tr("delete"),
                    cancel: tr("cancel"),
                    warehouse: tr("fieldWarehouse2"),
                    biriItem: tr("biriItem"),
                    noBiriItem: tr("noBiriItem"),
                  }}
                />
              </section>
              <HistoryFilters
                tab={tab}
                values={{ from: fromIso, to: toIso, q, kind }}
                clearHref={clearHref}
                labels={filterLabels}
              />
              <EntriesHistory
                rows={entries?.rows ?? []}
                total={entries?.total ?? 0}
                page={page}
                params={sp}
                pageKey={PAGE_KEY.entries}
                canEdit={canEntry}
                agentId={id}
                returnTo={returnTo}
                labels={{
                  date: tr("colDate"),
                  sheet: rowLabels.sheet,
                  net: tr("colNet"),
                  scrap: tr("colScrap"),
                  total: tr("colTotal"),
                  note: tr("fieldNote"),
                  actions: rowLabels.actions,
                  empty: tr("noEntries"),
                  edit: rowLabels.edit,
                  delete: rowLabels.delete,
                }}
              />
            </>
          ) : tab === "materials" ? (
            <>
                {canEntry ? (
                  <section className="rounded-2xl border border-border bg-card px-5 py-4">
                    <AddMovementForm
                      agentId={id}
                      returnTo={returnTo}
                      edit={editMovement}
                      items={items}
                      warehouses={warehouses}
                      labels={{
                        item: tr("materialStock"),
                        qty: tr("colQty"),
                        warehouse: tr("fieldWarehouse2"),
                        note: tr("fieldNote"),
                        date: tr("colDate"),
                        add: tr("addMovement"),
                        save: tr("save"),
                        delete: tr("delete"),
                        cancel: tr("cancel"),
                      }}
                    />
                  </section>
                ) : null}
              <HistoryFilters
                tab={tab}
                values={{ from: fromIso, to: toIso, q, kind }}
                clearHref={clearHref}
                labels={filterLabels}
              />
              <MovementsHistory
                rows={movements?.rows ?? []}
                total={movements?.total ?? 0}
                page={page}
                params={sp}
                pageKey={PAGE_KEY.materials}
                canEdit={canEntry}
                agentId={id}
                returnTo={returnTo}
                kindLabels={{
                  opening: tr("kindOpening"),
                  given: tr("kindGiven"),
                  received: tr("kindReceived"),
                  returned: tr("kindReturned"),
                }}
                labels={{
                  date: tr("colDate"),
                  sheet: rowLabels.sheet,
                  kind: tr("fieldKind"),
                  item: tr("materialStock"),
                  qty: tr("colQty"),
                  note: tr("fieldNote"),
                  corrected: tr("corrected"),
                  actions: rowLabels.actions,
                  empty: tr("noMovements"),
                  edit: rowLabels.edit,
                  delete: rowLabels.delete,
                }}
              />
            </>
          ) : (
            <>
                {canEntry ? (
                  <section className="rounded-2xl border border-border bg-card px-5 py-4">
                    <AddPaymentForm
                      agentId={id}
                      returnTo={returnTo}
                      edit={editPayment}
                      labels={{
                        kind: tr("fieldKind"),
                        amount: tr("fieldAmount"),
                        when: tr("fieldWhen"),
                        note: tr("fieldNote"),
                        add: tr("addPayment"),
                        save: tr("save"),
                        delete: tr("delete"),
                        cancel: tr("cancel"),
                        kinds: {
                          pre_adv: tr("kindPreAdv"),
                          advance: tr("kindAdvance"),
                          payment: tr("kindPayment"),
                          a_c_pay: tr("kindAcPay"),
                        },
                      }}
                    />
                  </section>
                ) : null}
              <HistoryFilters
                tab={tab}
                values={{ from: fromIso, to: toIso, q, kind }}
                kindOptions={[
                  { value: "pre_adv", label: tr("kindPreAdv") },
                  { value: "advance", label: tr("kindAdvance") },
                  { value: "payment", label: tr("kindPayment") },
                  { value: "a_c_pay", label: tr("kindAcPay") },
                ]}
                clearHref={clearHref}
                labels={filterLabels}
              />
              <PaymentsHistory
                rows={payments?.rows ?? []}
                total={payments?.total ?? 0}
                page={page}
                params={sp}
                pageKey={PAGE_KEY.payments}
                canEdit={canEntry}
                agentId={id}
                returnTo={returnTo}
                kindLabels={{
                  pre_adv: tr("kindPreAdv"),
                  advance: tr("kindAdvance"),
                  payment: tr("kindPayment"),
                  a_c_pay: tr("kindAcPay"),
                }}
                labels={{
                  date: tr("colDate"),
                  sheet: rowLabels.sheet,
                  kind: tr("fieldKind"),
                  amount: tr("colAmount"),
                  note: tr("fieldNote"),
                  actions: rowLabels.actions,
                  empty: tr("noPayments"),
                  edit: rowLabels.edit,
                  delete: rowLabels.delete,
                }}
              />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
