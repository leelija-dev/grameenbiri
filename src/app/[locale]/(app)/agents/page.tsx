import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { weekBounds } from "@/server/registers/formulas";

import { AgentDialog } from "./agent-dialog";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Flash codes the save actions redirect with. `agent_created` / `agent_dup`
 * predate this banner (they were silently dropped here) - the list is where
 * create and edit both land, so both are surfaced now.
 */
type Ns = "agents" | "registers";
const MSG: Record<string, { ns: Ns; key: string }> = {
  agent_created: { ns: "registers", key: "agentCreated" },
  agent_updated: { ns: "agents", key: "agentUpdated" },
};
const ERR: Record<string, { ns: Ns; key: string }> = {
  agent_dup: { ns: "registers", key: "errAgentDup" },
  agent_missing: { ns: "agents", key: "errAgentMissing" },
  bad_qty: { ns: "registers", key: "errQty" },
};

/**
 * Agent list - the app's front door after the register removal: not just a
 * directory, but a "who needs work" board. Every row carries the CURRENT
 * week at a glance (days entered, net, DUE, status) so nobody has to open
 * an agent to find out whether anything has been entered yet.
 *
 * Two renderings of the SAME data (the repo-wide list pattern): a table from
 * `md` up, one MobileCard per agent below it, so a phone never scrolls a
 * nine-column grid sideways. Both read the single `weekSummary()` call per
 * agent, so the two views cannot disagree.
 *
 * All week data is fetched in two bulk queries for the whole page - no
 * per-agent query.
 */
export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; msg?: string; err?: string }>;
}) {
  await requirePagePermission("agent.read");

  const t = await getTranslations("Agents");
  const tr = await getTranslations("Registers");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canManage = await hasPermission(userId, "agent.manage");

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

  const [agents, rawItems, agentCount] = await Promise.all([
    prisma.agent.findMany({
      where: { deletedAt: null },
      orderBy: { code: "asc" },
      skip: skipFor(page),
      take: PAGE_SIZE,
      include: {
        materials: { include: { stockItem: { select: { code: true, nameEn: true } } } },
        _count: { select: { dispatches: true, settlements: true } },
      },
    }),
    canManage
      ? prisma.stockItem.findMany({
          where: { deletedAt: null, isActive: true, kind: "raw" },
          select: { id: true, code: true, nameEn: true },
        })
      : Promise.resolve([]),
    prisma.agent.count({ where: { deletedAt: null } }),
  ]);

  // What the edit dialog posts back: the same scalars this row displays.
  const editOf = (a: (typeof agents)[number]) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    phone: a.phone,
    address: a.address,
    payPerBiri: Number(a.payPerBiri),
  });

  // Current week's state + the latest carried DUE, for the whole page.
  const weekStartDay =
    (await prisma.appSetting.findUnique({ where: { id: "singleton" } }))?.weekStartDay ?? 1;
  const bounds = weekBounds(new Date(), weekStartDay);
  const agentIds = agents.map((a) => a.id);
  const [weekRecords, closings] = await Promise.all([
    agentIds.length
      ? prisma.weeklyRecord.findMany({
          where: { agentId: { in: agentIds }, weekStart: bounds.start },
          select: {
            agentId: true,
            status: true,
            isFinal: true,
            dailyEntries: { select: { netQty: true } },
          },
        })
      : [],
    agentIds.length
      ? prisma.weeklyClosing.findMany({
          where: { weeklyRecord: { agentId: { in: agentIds } } },
          orderBy: { computedAt: "desc" }, // first row per agent = its latest
          select: { due: true, weeklyRecord: { select: { agentId: true } } },
        })
      : [],
  ]);

  const weekByAgent = new Map(weekRecords.map((r) => [r.agentId, r]));
  const dueByAgent = new Map<string, number>();
  for (const c of closings) {
    const agentId = c.weeklyRecord.agentId;
    if (!dueByAgent.has(agentId)) dueByAgent.set(agentId, Number(c.due));
  }

  const weekSummary = (agentId: string) => {
    const record = weekByAgent.get(agentId);
    const days = record?.dailyEntries.length ?? 0;
    const net = record
      ? record.dailyEntries.reduce((sum, e) => sum + Number(e.netQty), 0)
      : 0;
    const due = dueByAgent.get(agentId) ?? null;
    const badge = !record ? null : record.status === "closed" ? (
      <Badge variant="outline">{tr("closed")}</Badge>
    ) : record.isFinal ? (
      <Badge>{tr("final")}</Badge>
    ) : (
      <Badge variant="secondary">{tr("draft")}</Badge>
    );
    return { days, net, due, badge };
  };

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("agentsTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("agentsSubtitle")}</p>
        </div>
        {canManage ? <AgentDialog items={rawItems} returnTo="/agents" /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {agents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noAgents")}</p>
      ) : (
        <>
        <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs whitespace-nowrap uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">{t("colAgent")}</th>
                <th className="px-4 py-3">{t("agentMaterials")}</th>
                <th className="px-4 py-3">{t("payRate")}</th>
                <th className="px-4 py-3">{t("colDays")}</th>
                <th className="px-4 py-3">{tr("fNet")}</th>
                <th className="px-4 py-3">{tr("fDue")}</th>
                <th className="px-4 py-3">{t("colStatus")}</th>
                <th className="px-4 py-3">{t("colActivity")}</th>
                <th className="px-4 py-3 text-right">{t("openStatement")}</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => {
                const week = weekSummary(a.id);
                return (
                  <tr
                    key={a.id}
                    className="border-b border-border/50 last:border-0 [&>td]:align-top"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{a.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{a.code}</div>
                      {a.address ? (
                        <div className="text-xs text-muted-foreground">{a.address}</div>
                      ) : null}
                      {a.phone ? (
                        <div className="font-mono text-xs text-muted-foreground">{a.phone}</div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {a.materials.length > 0 ? (
                          a.materials.map((m) => (
                            <Badge key={m.stockItemId} variant="secondary">
                              {m.stockItem.code}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">{Number(a.payPerBiri)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <Num value={week.days} />/<Num value={7} /> {t("daysEntered")}
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <Num value={week.net} />
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {week.due === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className={week.due < 0 ? "text-destructive" : ""}>
                          ₹<Num value={week.due} />
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {week.badge ?? <Badge variant="outline">{t("weekNotOpened")}</Badge>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      <Num value={a._count.dispatches} /> {t("dispatchesTitle")} ·{" "}
                      <Num value={a._count.settlements} /> {t("settlementsHistory")}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {canManage ? (
                          <AgentDialog agent={editOf(a)} returnTo="/agents" />
                        ) : null}
                        <Link
                          href={`/agents/${a.id}`}
                          className="inline-block rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                        >
                          {t("openStatement")}
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <ul className="flex flex-col gap-3 md:hidden">
          {agents.map((a) => {
            const week = weekSummary(a.id);
            return (
              <MobileCard
                key={a.id}
                title={a.name}
                meta={
                  <>
                    <span className="font-mono">{a.code}</span>
                    {a.phone ? (
                      <>
                        {" · "}
                        <span className="font-mono">{a.phone}</span>
                      </>
                    ) : null}
                  </>
                }
                badge={week.badge ?? <Badge variant="outline">{t("weekNotOpened")}</Badge>}
                fields={[
                  {
                    label: t("colAddress"),
                    value: a.address ?? "—",
                    full: true,
                  },
                  {
                    label: t("agentMaterials"),
                    value:
                      a.materials.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {a.materials.map((m) => (
                            <Badge key={m.stockItemId} variant="secondary">
                              {m.stockItem.code}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        "—"
                      ),
                  },
                  {
                    label: t("payRate"),
                    value: <span className="font-mono">{Number(a.payPerBiri)}</span>,
                  },
                  {
                    label: t("colDays"),
                    value: (
                      <>
                        <Num value={week.days} />/<Num value={7} /> {t("daysEntered")}
                      </>
                    ),
                  },
                  {
                    label: tr("fNet"),
                    value: (
                      <span className="font-mono">
                        <Num value={week.net} />
                      </span>
                    ),
                  },
                  {
                    label: tr("fDue"),
                    value:
                      week.due === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span
                          className={`font-mono ${week.due < 0 ? "text-destructive" : ""}`}
                        >
                          ₹<Num value={week.due} />
                        </span>
                      ),
                  },
                  {
                    label: t("colActivity"),
                    value: (
                      <>
                        <Num value={a._count.dispatches} /> {t("dispatchesTitle")} ·{" "}
                        <Num value={a._count.settlements} /> {t("settlementsHistory")}
                      </>
                    ),
                    full: true,
                  },
                ]}
                actions={
                  <>
                    {canManage ? (
                      <AgentDialog agent={editOf(a)} returnTo="/agents" />
                    ) : null}
                    <Link
                      href={`/agents/${a.id}`}
                      className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      {t("openStatement")}
                    </Link>
                  </>
                }
              />
            );
          })}
        </ul>
        </>
      )}

      <Pagination page={page} total={agentCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
