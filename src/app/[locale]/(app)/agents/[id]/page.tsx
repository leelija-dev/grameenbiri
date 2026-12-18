import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import {
  computeSettlement,
  listSettlements,
  SettlementError,
  type SettlementResult,
} from "@/server/agents/settlement";
import { listDispatches } from "@/server/agents/dispatches";
import { getRecordDetail, listWeeksForAgent } from "@/server/registers/records";

import { openWeekAction } from "../actions";
import { AgentDialog } from "../agent-dialog";
import { AddMovementForm } from "@/components/agent-week/add-movement-form";
import { AddPaymentForm } from "@/components/agent-week/add-payment-form";
import { DailyEntriesForm } from "@/components/agent-week/daily-entries-form";
import { RecordActions } from "@/components/agent-week/record-actions";

import { DispatchForm } from "./dispatch-form";
import { ReturnForm } from "./return-form";
import { SettleButton } from "./settle-button";

export const metadata = { robots: { index: false, follow: false } };

/**
 * THE agent workspace (register removal, stage 1): one long page holding the
 * whole week - day rows, materials, money, live totals, lifecycle - plus the
 * dispatch and settlement sections it already had. The week strip is
 * calendar-based (8 cells, current week by default) and a week with no record
 * shows a single "open this week" button instead of a navigation journey.
 *
 * Banners: messages come from two namespaces - this page's own actions
 * (Agents) and the week's actions (Registers) - so each is mapped with its
 * namespace rather than guessed at render time.
 */

type Ns = "agents" | "registers";
const MSG: Record<string, { ns: Ns; key: string }> = {
  dispatch: { ns: "agents", key: "dispatchCreated" },
  return: { ns: "agents", key: "materialReturned" },
  settled: { ns: "agents", key: "settled" },
  entries: { ns: "registers", key: "entriesSaved" },
  movement: { ns: "registers", key: "movementAdded" },
  payment: { ns: "registers", key: "paymentAdded" },
  final: { ns: "registers", key: "recordFinalized" },
  closed: { ns: "registers", key: "recordClosed" },
  reopened: { ns: "registers", key: "recordReopened" },
  record_created: { ns: "registers", key: "recordCreated" },
  agent_updated: { ns: "agents", key: "agentUpdated" },
};
const ERR: Record<string, { ns: Ns; key: string }> = {
  errAlreadyReturned: { ns: "agents", key: "errAlreadyReturned" },
  errDispatchQty: { ns: "agents", key: "errDispatchQty" },
  errNotClosed: { ns: "agents", key: "errNotClosed" },
  errEarlierOpen: { ns: "agents", key: "errEarlierOpen" },
  errSettleExists: { ns: "agents", key: "errSettleExists" },
  final: { ns: "registers", key: "errNotFinal" },
  closed: { ns: "registers", key: "errQty" },
  not_final: { ns: "registers", key: "errNotFinal" },
  no_entries: { ns: "registers", key: "errNoEntries" },
  bad_date: { ns: "registers", key: "errDate" },
  bad_qty: { ns: "registers", key: "errQty" },
  forbidden: { ns: "registers", key: "errForbidden" },
  not_found: { ns: "registers", key: "errNotFound" },
  record_exists: { ns: "registers", key: "errRecordExists" },
  agent_missing: { ns: "agents", key: "errAgentMissing" },
};

const KIND_LABEL: Record<string, string> = {
  opening: "kindOpening",
  given: "kindGiven",
  received: "kindReceived",
  returned: "kindReturned",
};
const PAY_LABEL: Record<string, string> = {
  pre_adv: "kindPreAdv",
  advance: "kindAdvance",
  payment: "kindPayment",
  a_c_pay: "kindAcPay",
};

function dayRows(start: Date, end: Date): Date[] {
  const days: Date[] = [];
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86_400_000)) {
    days.push(new Date(d));
  }
  return days;
}

export default async function AgentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ week?: string; msg?: string; err?: string; page?: string; spage?: string }>;
}) {
  await requirePagePermission("agent.read");

  const t = await getTranslations("Agents");
  const tr = await getTranslations("Registers");
  const { id } = await params;
  const sp = await searchParams;
  const { week, msg, err } = sp;
  // Dispatches and settlements are two independent lists on one page, so they
  // get two keys: `page` and `spage`.
  const page = pageNum(sp);
  const spage = pageNum(sp, "spage");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canDispatch, canSettle, canEntry, canClose, canCorrect, canViewWeek, canManage] =
    await Promise.all([
      hasPermission(userId, "agent.dispatch_write"),
      hasPermission(userId, "agent.settlement_write"),
      hasPermission(userId, "register.entry"),
      hasPermission(userId, "register.close"),
      // Reopening a closed week is an admin correction (was register.assign_books).
      hasPermission(userId, "data.correct"),
      // The week sheet is register data: agents are visible to anyone with
      // agent.read, but the sheet keeps its own gate (admin toggles it per user,
      // exactly as PLAN §6 specified for agent handlers).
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

  // --- week strip:8 calendar cells, CURRENT week unless ?week= says otherwise
  const cells = await listWeeksForAgent(id);
  const requested = week && cells.some((c) => c.weekStart === week) ? week : null;
  const activeWeek = requested ?? cells[5]?.weekStart ?? null;
  const activeCell = cells.find((c) => c.weekStart === activeWeek) ?? null;

  // The selected week's sheet - null until the week is opened, and only for
  // someone who may see register data at all.
  const detail =
    activeCell?.recordId && canViewWeek ? await getRecordDetail(activeCell.recordId) : null;

  const [items, warehouses, dispatches, settlements, dispatchCount, settlementCount] =
    await Promise.all([
      detail
        ? prisma.stockItem.findMany({
            where: { deletedAt: null, isActive: true },
            orderBy: { code: "asc" },
            select: { id: true, code: true, nameEn: true, uomId: true },
          })
        : [],
      prisma.warehouse.findMany({
        where: { isActive: true },
        orderBy: { code: "asc" },
        select: { id: true, code: true },
      }),
      listDispatches(id, PAGE_SIZE, skipFor(page)),
      listSettlements(id, PAGE_SIZE, skipFor(spage)),
      prisma.agentDispatch.count({ where: { agentId: id } }),
      prisma.agentSettlement.count({ where: { agentId: id } }),
    ]);

  let settlement: SettlementResult | null = null;
  let settlementErr: string | null = null;
  if (activeWeek) {
    try {
      settlement = await computeSettlement(id, activeWeek);
    } catch (e) {
      if (e instanceof SettlementError) {
        settlementErr =
          e.code === "not_closed"
            ? "errNotClosed"
            : e.code === "earlier_open"
              ? "errEarlierOpen"
              : "errNotClosed";
      } else throw e;
    }
  }

  const msgEntry = msg ? MSG[msg] : null;
  const errEntry = err ? ERR[err] : null;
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

  const record = detail?.record;
  const statusBadge =
    record?.status === "closed"
      ? tr("closed")
      : record?.isFinal
        ? tr("final")
        : tr("draft");
  const daysEntered = detail ? detail.entries.length : 0;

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
          {canManage ? (
            <AgentDialog
              agent={{
                id: agent.id,
                code: agent.code,
                name: agent.name,
                phone: agent.phone,
                address: agent.address,
                payPerBiri: Number(agent.payPerBiri),
              }}
              returnTo={`/agents/${agent.id}`}
            />
          ) : null}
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

      {/* Week strip - calendar based, so it exists even with no records */}
      <div className="flex flex-wrap gap-2">
        {cells.map((c) => {
          const isActive = c.weekStart === activeWeek;
          return (
            <Link
              key={c.weekStart}
              href={`/agents/${id}?week=${c.weekStart}`}
              className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
                isActive
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:border-primary/50"
              }`}
            >
              <div className="font-medium">{c.weekStart.slice(5)}</div>
              <div className={`text-xs ${isActive ? "opacity-80" : "text-muted-foreground"}`}>
                {c.recordCode ? `Sl. ${c.recordCode}` : "—"}
                {c.status === "closed" ? " ✓" : c.status === "open" ? " •" : ""}
              </div>
            </Link>
          );
        })}
      </div>

      {/* ---- Week sheet: open it, or edit it ---------------------------- */}
      {!canViewWeek ? null : !detail ? (
        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">{tr("sheetTitle")} — {activeWeek}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("openWeekHint")}</p>
          <form action={openWeekAction} className="mt-4">
            <input type="hidden" name="agentId" value={id} />
            <input type="hidden" name="weekStart" value={activeWeek ?? ""} />
            <button
              type="submit"
              disabled={!canEntry || !activeWeek}
              className="h-10 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {t("openWeek")}
            </button>
          </form>
        </section>
      ) : (
        <>
          {/* Sheet header */}
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="font-mono text-lg font-semibold text-primary">
                Sl. {record!.recordCode}
              </span>
              <Badge
                variant={
                  record!.status === "closed" ? "outline" : record!.isFinal ? "default" : "secondary"
                }
              >
                {statusBadge}
              </Badge>
              <Badge variant="outline">
                {record!.openingSource === "carry" ? tr("openingCarry") : tr("openingManual")}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {daysEntered}/7 {t("daysEntered")}
              </span>
            </div>
          </section>

          {/* Day rows (net / scrap / total / note) */}
          <section className="rounded-2xl border border-border bg-card">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-semibold">{tr("dailyEntries")}</h2>
            </div>
            <DailyEntriesForm
              recordId={record!.id}
              returnTo={`/agents/${id}?week=${activeWeek ?? ""}`}
              days={dayRows(record!.weekStart, record!.weekEnd).map((d) => {
                const iso = d.toISOString().slice(0, 10);
                const entry = detail!.entries.find((e) => e.entryDate.toISOString().slice(0, 10) === iso);
                return {
                  iso,
                  label: d.toLocaleDateString("en-GB", {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                  }),
                  net: entry?.net ?? null,
                  scrap: entry?.scrap ?? null,
                  total: entry?.total ?? null,
                  note: entry?.note ?? null,
                };
              })}
              canEdit={detail!.canEdit && canEntry}
              labels={{
                date: tr("colDate"),
                net: tr("colNet"),
                scrap: tr("colScrap"),
                total: tr("colTotal"),
                note: tr("fieldNote"),
                save: tr("saveEntries"),
              }}
            />
          </section>

          {/* Materials (আমাক / পাওয়া / রিটার্ন) */}
          <section className="rounded-2xl border border-border bg-card">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-semibold">{tr("movementsSec")}</h2>
            </div>
            <div className="px-5 py-4">
              {detail!.movements.length === 0 ? (
                <p className="mb-4 text-sm text-muted-foreground">{tr("noMovements")}</p>
              ) : (
                <ul className="mb-4 divide-y divide-border/50">
                  {detail!.movements.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span>
                        <Badge variant="secondary" className="mr-2">
                          {tr((KIND_LABEL[m.kind] ?? "kindOpening") as "kindOpening")}
                        </Badge>
                        <span className="font-mono text-xs text-muted-foreground">
                          {m.stockItem.code}
                        </span>{" "}
                        {m.stockItem.nameEn}
                        {m.note ? (
                          <span className="ml-2 text-xs text-muted-foreground">— {m.note}</span>
                        ) : null}
                      </span>
                      <span className="font-mono">
                        <Num value={m.quantity} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {detail!.canEdit && canEntry ? (
                <AddMovementForm
                  recordId={record!.id}
                  returnTo={`/agents/${id}?week=${activeWeek ?? ""}`}
                  items={items}
                  labels={{
                    kind: tr("movementKindLabel"),
                    item: tr("materialStock"),
                    qty: tr("colQty"),
                    note: tr("fieldNote"),
                    add: tr("addMovement"),
                    kinds: {
                      opening: tr("kindOpening"),
                      given: tr("kindGiven"),
                      received: tr("kindReceived"),
                      returned: tr("kindReturned"),
                    },
                  }}
                />
              ) : null}
            </div>
          </section>

          {/* Money */}
          <section className="rounded-2xl border border-border bg-card">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-semibold">{tr("paymentsSec")}</h2>
            </div>
            <div className="px-5 py-4">
              {detail!.payments.length === 0 ? (
                <p className="mb-4 text-sm text-muted-foreground">{tr("noPayments")}</p>
              ) : (
                <ul className="mb-4 divide-y divide-border/50">
                  {detail!.payments.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span>
                        <Badge variant="secondary" className="mr-2">
                          {tr((PAY_LABEL[p.kind] ?? "kindPayment") as "kindPayment")}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {p.paidOn.toISOString().slice(0, 10)}
                        </span>
                        {p.note ? (
                          <span className="ml-2 text-xs text-muted-foreground">— {p.note}</span>
                        ) : null}
                      </span>
                      <span className="font-mono">
                        ₹<Num value={p.amount} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {detail!.canEdit && canEntry ? (
                <AddPaymentForm
                  recordId={record!.id}
                  returnTo={`/agents/${id}?week=${activeWeek ?? ""}`}
                  labels={{
                    kind: tr("paymentsSec"),
                    amount: tr("fieldAmount"),
                    when: tr("fieldWhen"),
                    add: tr("addPayment"),
                    kinds: {
                      pre_adv: tr("kindPreAdv"),
                      advance: tr("kindAdvance"),
                      payment: tr("kindPayment"),
                      a_c_pay: tr("kindAcPay"),
                    },
                  }}
                />
              ) : null}
            </div>
          </section>

          {/* Live totals - the spreadsheet's footer block */}
          <section className="rounded-2xl border border-primary/40 bg-card p-5">
            <h2 className="mb-3 font-semibold">{tr("footerTitle")}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Stat label={tr("fNet")} value={<Num value={detail!.footer.netTotal} />} />
              <Stat label={tr("fScrap")} value={<Num value={detail!.footer.scrapTotal} />} />
              <Stat label={tr("fScrapPct")} value={<><Num value={detail!.footer.scrapPct} />%</>} />
              <Stat label={tr("fHapta")} value={<>₹<Num value={detail!.footer.hapta} /></>} />
              <Stat label={tr("fTotalPay")} value={<>₹<Num value={detail!.footer.totalPay} /></>} />
              <Stat
                label={tr("fDue")}
                value={<>₹<Num value={detail!.footer.due} /></>}
                danger={detail!.footer.due < 0}
              />
            </div>

            {detail!.footer.materials.length > 0 ? (
              <table className="mt-5 w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-3">{tr("fMaterial")}</th>
                    <th className="py-2 pr-3 text-right">{tr("fProvided")}</th>
                    <th className="py-2 pr-3 text-right">{tr("fExpense")}</th>
                    <th className="py-2 text-right">{tr("fBalance")}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail!.footer.materials.map((m) => {
                    const def = detail!.materials.find((d) => d.stockItemId === m.stockItemId);
                    return (
                      <tr key={m.stockItemId} className="border-b border-border/40 last:border-0">
                        <td className="py-2 pr-3 font-mono text-xs">{def?.code ?? m.stockItemId}</td>
                        <td className="py-2 pr-3 text-right font-mono">
                          <Num value={m.provided} />
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">
                          <Num value={m.expense} />
                        </td>
                        <td className="py-2 text-right font-mono">
                          <Num value={m.balance} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
          </section>

          {/* Lifecycle */}
          {record!.status !== "closed" ? (
            <RecordActions
              recordId={record!.id}
              returnTo={`/agents/${id}?week=${activeWeek ?? ""}`}
              canEdit={detail!.canEdit && canEntry}
              canClose={canClose && canEntry}
              isFinal={record!.isFinal}
              labels={{
                saveFinal: tr("saveFinal"),
                saveFinalTitle: tr("saveFinalTitle"),
                saveFinalWarn: tr("saveFinalWarn"),
                closeWeek: tr("closeWeek"),
                closeTitle: tr("closeWeek"),
                closeWarn: tr("recordClosed"),
                reopen: tr("reopen"),
              }}
            />
          ) : canCorrect ? (
            <RecordActions
              recordId={record!.id}
              returnTo={`/agents/${id}?week=${activeWeek ?? ""}`}
              canEdit={false}
              canClose={false}
              isFinal
              reopenOnly
              labels={{
                saveFinal: tr("saveFinal"),
                saveFinalTitle: tr("saveFinalTitle"),
                saveFinalWarn: tr("saveFinalWarn"),
                closeWeek: tr("closeWeek"),
                closeTitle: tr("closeWeek"),
                closeWarn: tr("recordClosed"),
                reopen: tr("reopen"),
              }}
            />
          ) : null}
        </>
      )}

      {/* ---- Dispatch -------------------------------------------------- */}
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-3 font-semibold">{t("dispatchesTitle")}</h2>
        {canDispatch ? (
          <div className="mb-4">
            <DispatchForm
              agentId={id}
              warehouses={warehouses}
              items={items}
              labels={{
                item: t("fieldDispatchItem"),
                qty: t("fieldDispatchQty"),
                warehouse: t("fieldWarehouse2"),
                add: t("newDispatch"),
                note: t("note"),
              }}
            />
          </div>
        ) : null}

        {dispatches.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noDispatches")}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {dispatches.map((d) => (
              <li key={d.id} className="rounded-xl border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">
                    {d.dispatchedAt.toISOString().slice(0, 10)}
                  </span>
                  <Badge
                    variant={d.status === "closed" ? "outline" : d.status === "partial" ? "default" : "secondary"}
                  >
                    {d.status === "closed"
                      ? t("statusClosed")
                      : d.status === "partial"
                        ? t("statusPartial")
                        : t("statusOpen")}
                  </Badge>
                </div>
                <ul className="mt-2 flex flex-col gap-2">
                  {d.items.map((it) => {
                    const sent = Number(it.qtySent);
                    const back = Number(it.qtyReturned);
                    const remaining = sent - back;
                    return (
                      <li key={it.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                        <span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {it.stockItem.code}
                          </span>{" "}
                          <span className="font-mono">
                            <Num value={back} />/<Num value={sent} /> {it.stockItem.uom.code}
                          </span>
                        </span>
                        {remaining > 1e-9 && canDispatch ? (
                          <ReturnForm
                            dispatchId={d.id}
                            agentId={id}
                            stockItemId={it.stockItemId}
                            max={remaining}
                            uomCode={it.stockItem.uom.code}
                            label={t("recordReturn")}
                            qtyLabel={t("returnQty")}
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}

        <Pagination page={page} total={dispatchCount} pageSize={PAGE_SIZE} params={sp} />
      </section>

      {/* ---- Settlement ------------------------------------------------ */}
      <section className="rounded-2xl border border-primary/40 bg-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">{t("statementTitle")}</h2>
          {settlement && !settlement.alreadySettled && canSettle ? (
            <SettleButton agentId={id} weekStart={settlement.weekStart} label={t("settle")} />
          ) : null}
          {settlement?.alreadySettled ? <Badge>{t("alreadySettled")}</Badge> : null}
        </div>

        {settlementErr ? (
          <p className="text-sm text-muted-foreground">{t(settlementErr as "errNotClosed")}</p>
        ) : settlement ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label={t("settlementExpected")} value={<Num value={settlement.expectedBiri} />} />
              <Stat label={t("settlementActual")} value={<Num value={settlement.actualBiri} />} />
              <Stat label={t("settlementScrap")} value={<Num value={settlement.scrapBiri} />} />
              <Stat label={t("settlementCarryIn")} value={<Num value={settlement.carryInShortfall} />} />
              <Stat
                label={t("settlementShortfall")}
                value={<Num value={settlement.shortfall} />}
                danger={settlement.shortfall > 0}
              />
              <Stat
                label={t("settlementExcess")}
                value={<Num value={settlement.excessBiri} />}
                danger={settlement.excessBiri > 0}
              />
              <Stat label={t("settlementHapta")} value={<>₹<Num value={settlement.hapta} /></>} />
              <Stat
                label={t("settlementDues")}
                value={<>₹<Num value={settlement.dues} /></>}
                danger={settlement.dues < 0}
              />
            </div>

            {settlement.materials.length > 0 ? (
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-3">{t("estDetail")}</th>
                    <th className="py-2 pr-3 text-right">{t("colProvided2")}</th>
                    <th className="py-2 pr-3 text-right">{t("colRate")}</th>
                    <th className="py-2 text-right">{t("colEstimate")}</th>
                  </tr>
                </thead>
                <tbody>
                  {settlement.materials.map((m) => (
                    <tr key={m.stockItemId} className="border-b border-border/40 last:border-0">
                      <td className="py-2 pr-3 font-mono text-xs">{m.code}</td>
                      <td className="py-2 pr-3 text-right font-mono">
                        <Num value={m.provided} />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{m.rate}</td>
                      <td className="py-2 text-right font-mono">
                        {m.provided > 0 ? <Num value={m.expected} /> : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noWeekRecord")}</p>
        )}
      </section>

      {/* ---- Settlement history ---------------------------------------- */}
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-3 font-semibold">{t("settlementsHistory")}</h2>
        {settlements.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noSettlements")}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-3">{t("colPeriod")}</th>
                    <th className="py-2 pr-3 text-right">{t("colExpected")}</th>
                    <th className="py-2 pr-3 text-right">{t("colActual")}</th>
                    <th className="py-2 pr-3 text-right">{t("colCarry")}</th>
                    <th className="py-2 pr-3 text-right">{t("settlementHapta")}</th>
                    <th className="py-2 text-right">{t("settlementDues")}</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.map((s) => (
                    <tr key={s.id} className="border-b border-border/40 last:border-0">
                      <td className="py-2 pr-3 font-mono text-xs">
                        {s.periodStart.toISOString().slice(0, 10)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        <Num value={Number(s.expectedBiri)} />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        <Num value={Number(s.actualBiri)} />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        <Num value={Number(s.carryOutShortfall)} />
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        ₹<Num value={Number(s.amount)} />
                      </td>
                      <td className="py-2 text-right font-mono">
                        ₹<Num value={Number(s.dues)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col gap-3 md:hidden">
              {settlements.map((s) => (
                <MobileCard
                  key={s.id}
                  title={<span className="font-mono">{s.periodStart.toISOString().slice(0, 10)}</span>}
                  fields={[
                    { label: t("colExpected"), value: <Num value={Number(s.expectedBiri)} /> },
                    { label: t("colActual"), value: <Num value={Number(s.actualBiri)} /> },
                    { label: t("colCarry"), value: <Num value={Number(s.carryOutShortfall)} /> },
                    { label: t("settlementHapta"), value: <>₹<Num value={Number(s.amount)} /></> },
                    { label: t("settlementDues"), value: <>₹<Num value={Number(s.dues)} /></> },
                  ]}
                />
              ))}
            </ul>
          </>
        )}

        <Pagination page={spage} total={settlementCount} pageSize={PAGE_SIZE} params={sp} param="spage" />
      </section>
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: React.ReactNode; danger?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-background p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-1 font-mono text-lg font-semibold ${danger ? "text-destructive" : ""}`}>
        {value}
      </div>
    </div>
  );
}
