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

import { DispatchForm } from "./dispatch-form";
import { ReturnForm } from "./return-form";
import { SettleButton } from "./settle-button";

export const metadata = { robots: { index: false, follow: false } };

const MSG: Record<string, string> = {
  dispatch: "dispatchCreated",
  return: "materialReturned",
  settled: "settled",
};
const ERR: Record<string, string> = {
  errAlreadyReturned: "errAlreadyReturned",
  errDispatchQty: "errDispatchQty",
  errNotClosed: "errNotClosed",
  errEarlierOpen: "errEarlierOpen",
  errSettleExists: "errSettleExists",
};

export default async function AgentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ week?: string; msg?: string; err?: string; page?: string; spage?: string }>;
}) {
  await requirePagePermission("agent.read");

  const t = await getTranslations("Agents");
  const { id } = await params;
  const sp = await searchParams;
  const { week, msg, err } = sp;
  // Dispatches and settlements are two independent lists on one page, so they
  // get two keys: `page` and `spage`.
  const page = pageNum(sp);
  const spage = pageNum(sp, "spage");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canDispatch, canSettle] = await Promise.all([
    hasPermission(userId, "agent.dispatch_write"),
    hasPermission(userId, "agent.settlement_write"),
  ]);

  const agent = await prisma.agent.findFirst({
    where: { id, deletedAt: null },
    include: {
      materials: { include: { stockItem: { select: { id: true, code: true, nameEn: true } } } },
    },
  });
  if (!agent) redirect("/agents");

  const [records, warehouses, items, dispatches, settlements, dispatchCount, settlementCount] =
    await Promise.all([
      prisma.weeklyRecord.findMany({
        where: { agentId: id },
        orderBy: { weekStart: "desc" },
        take: 26,
        select: { id: true, weekStart: true, weekEnd: true, status: true, recordCode: true, registerBook: { select: { name: true } } },
      }),
      prisma.warehouse.findMany({ where: { isActive: true }, orderBy: { code: "asc" }, select: { id: true, code: true } }),
      prisma.stockItem.findMany({ where: { deletedAt: null, isActive: true, kind: "raw" }, orderBy: { code: "asc" }, select: { id: true, code: true, nameEn: true, uomId: true } }),
      listDispatches(id, PAGE_SIZE, skipFor(page)),
      listSettlements(id, PAGE_SIZE, skipFor(spage)),
      prisma.agentDispatch.count({ where: { agentId: id } }),
      prisma.agentSettlement.count({ where: { agentId: id } }),
    ]);

  const activeWeek = week ?? records[0]?.weekStart.toISOString().slice(0, 10) ?? null;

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

  const msgKey = msg && msg in MSG ? (MSG[msg] as "dispatchCreated") : null;
  const errKey = err && err in ERR ? (ERR[err] as "errDispatchQty") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <Link href="/agents" className="text-sm text-muted-foreground hover:underline">
          ← {t("agentsTitle")}
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          {agent.name} <span className="font-mono text-base text-muted-foreground">({agent.code})</span>
        </h1>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <Badge variant="outline">
            {t("payRate")}: {Number(agent.payPerBiri)}
          </Badge>
          {agent.materials.map((m) => (
            <Badge key={m.stockItemId} variant="secondary">
              {m.stockItem.code}
            </Badge>
          ))}
        </div>
      </div>

      {msgKey ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{t(msgKey)}</div>
      ) : null}
      {errKey ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {t(errKey)}
        </div>
      ) : null}

      {/* Week selector */}
      {records.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {records.map((r) => {
            const iso = r.weekStart.toISOString().slice(0, 10);
            const active = iso === activeWeek;
            return (
              <Link
                key={r.id}
                href={`/agents/${id}?week=${iso}`}
                className={`rounded-lg border px-3 py-2 text-sm ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/50"}`}
              >
                <div className="font-medium">{iso.slice(5)}</div>
                <div className={`text-xs ${active ? "opacity-80" : "text-muted-foreground"}`}>
                  {r.registerBook ? `${r.registerBook.name} · ` : ""}Sl.{r.recordCode}{" "}
                  {r.status === "closed" ? "✓" : "•"}
                </div>
              </Link>
            );
          })}
        </div>
      ) : null}

      {/* Settlement statement */}
      <section className="rounded-2xl border border-primary/40 bg-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">{t("statementTitle")}</h2>
          {settlement && !settlement.alreadySettled && canSettle ? (
            <SettleButton agentId={id} weekStart={settlement.weekStart} label={t("settle")} />
          ) : null}
          {settlement?.alreadySettled ? (
            <Badge>{t("alreadySettled")}</Badge>
          ) : null}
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
                      <td className="py-2 pr-3 text-right font-mono">{<Num value={m.provided} />}</td>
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

      {/* Dispatches */}
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-3 font-semibold">{t("dispatchesTitle")}</h2>
        {canDispatch ? (
          <div className="mb-4">
            <DispatchForm agentId={id} warehouses={warehouses} items={items} labels={{
              item: t("fieldDispatchItem"), qty: t("fieldDispatchQty"), warehouse: t("fieldWarehouse2"),
              add: t("newDispatch"), note: t("note"),
            }} />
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
                          <span className="font-mono text-xs text-muted-foreground">{it.stockItem.code}</span>{" "}
                          <span className="font-mono">
                            {<Num value={back} />}/{<Num value={sent} />} {it.stockItem.uom.code}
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

      {/* Settlement history */}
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
                    <td className="py-2 pr-3 text-right font-mono">{<Num value={Number(s.expectedBiri)} />}</td>
                    <td className="py-2 pr-3 text-right font-mono">{<Num value={Number(s.actualBiri)} />}</td>
                    <td className="py-2 pr-3 text-right font-mono">{<Num value={Number(s.carryOutShortfall)} />}</td>
                    <td className="py-2 pr-3 text-right font-mono">₹{<Num value={Number(s.amount)} />}</td>
                    <td className="py-2 text-right font-mono">₹{<Num value={Number(s.dues)} />}</td>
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
      </section>

      <Pagination page={spage} total={settlementCount} pageSize={PAGE_SIZE} params={sp} param="spage" />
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
