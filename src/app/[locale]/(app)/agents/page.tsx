import { Badge, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";

import { CreateAgentDialog } from "../registers/create-agent-dialog";

export const metadata = { robots: { index: false, follow: false } };

export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requirePagePermission("agent.read");

  const t = await getTranslations("Agents");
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
          {agents.map((a) => (
            <div key={a.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-muted-foreground">{a.code}</span>
                <Badge variant="outline">
                  {t("payRate")}: {Number(a.payPerBiri)}
                </Badge>
              </div>
              <p className="mt-2 font-medium">{a.name}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {a.materials.map((m) => (
                  <Badge key={m.stockItemId} variant="secondary">
                    {m.stockItem.code}
                  </Badge>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {a._count.dispatches} {t("dispatchesTitle")} · {a._count.settlements} {t("settlementsHistory")}
                </span>
                <Link
                  href={`/agents/${a.id}`}
                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  {t("openStatement")}
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} total={agentCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
