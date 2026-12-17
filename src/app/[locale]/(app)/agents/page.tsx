import { Badge, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { weekBounds } from "@/server/registers/formulas";

import { CreateAgentDialog } from "../registers/create-agent-dialog";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Agent list - the app's front door after the register removal: not just a
 * directory, but a "who needs work" board. Each card carries the CURRENT
 * week at a glance (days entered, net, DUE, status) so nobody has to open
 * an agent to find out whether anything has been entered yet.
 *
 * All week data is fetched in two bulk queries for the whole page - no
 * per-agent query.
 */
export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requirePagePermission("agent.read");

  const t = await getTranslations("Agents");
  const tr = await getTranslations("Registers");
  const sp = await searchParams;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canManage = await hasPermission(userId, "agent.manage");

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
        {canManage ? <CreateAgentDialog items={rawItems} /> : null}
      </div>

      {agents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noAgents")}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((a) => {
            const week = weekSummary(a.id);
            return (
              <div key={a.id} className="flex flex-col rounded-2xl border border-border bg-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{a.code}</span>
                  <Badge variant="outline">
                    {t("payRate")}: {Number(a.payPerBiri)}
                  </Badge>
                </div>
                <p className="mt-2 font-medium">{a.name}</p>
                {a.address ? (
                  <p className="mt-0.5 text-sm text-muted-foreground">{a.address}</p>
                ) : null}
                {a.phone ? (
                  <p className="font-mono text-xs text-muted-foreground">{a.phone}</p>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {a.materials.map((m) => (
                    <Badge key={m.stockItemId} variant="secondary">
                      {m.stockItem.code}
                    </Badge>
                  ))}
                </div>

                {/* This week, at a glance */}
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-background px-3 py-2 text-xs">
                  <span className="font-medium">
                    <Num value={week.days} />/<Num value={7} /> {t("daysEntered")}
                  </span>
                  <span className="text-muted-foreground">
                    {tr("fNet")}:{" "}
                    <span className="font-mono text-foreground">
                      <Num value={week.net} />
                    </span>
                  </span>
                  <span className="text-muted-foreground">
                    {tr("fDue")}:{" "}
                    {week.due === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <span className={`font-mono ${week.due < 0 ? "text-destructive" : "text-foreground"}`}>
                        ₹<Num value={week.due} />
                      </span>
                    )}
                  </span>
                  <span className="ms-auto">
                    {week.badge ?? <Badge variant="outline">{t("weekNotOpened")}</Badge>}
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
                  <span>
                    {a._count.dispatches} {t("dispatchesTitle")} · {a._count.settlements}{" "}
                    {t("settlementsHistory")}
                  </span>
                  <Link
                    href={`/agents/${a.id}`}
                    className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    {t("openStatement")}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Pagination page={page} total={agentCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
