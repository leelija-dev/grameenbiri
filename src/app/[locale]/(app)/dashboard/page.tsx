import { redirect } from "next/navigation";

import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getEffectivePermissions } from "@/lib/permissions";
import { countLowStockItems } from "@/server/stock/items";
import { Link } from "@/i18n/navigation";
import { Num } from "@/components/num";

/**
 * Dashboard KPIs (PLAN M2): four cheap counts/sums every role sees, plus
 * quick links. The week sheet lives on the agent page. */
export default async function DashboardPage() {
  const t = await getTranslations("Dashboard");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  if (!userId) redirect("/login");

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [perms, weekSheets, low, weekNet, weekPic] = await Promise.all([
    getEffectivePermissions(userId),
    // Sheets open for the CURRENT week (weeks never freeze - "every week is
    // open" is meaningless, so the useful number is how many are in progress).
    prisma.weeklyRecord.count({
      where: { weekStart: { lte: new Date() }, weekEnd: { gte: today } },
    }),
    // Low stock: items at/below their reorder level. Items with no balance
    // row yet count as stock 0 - see countLowStockItems().
    countLowStockItems(),
    // This week's production (net) across all books.
    (async () => {
      const now = new Date();
      const dow = (now.getUTCDay() + 6) % 7; // Monday-based
      const weekStart = new Date(now.getTime() - dow * 86_400_000);
      weekStart.setUTCHours(0, 0, 0, 0);
      const agg = await prisma.registerDailyEntry.aggregate({
        where: { entryDate: { gte: weekStart } },
        _sum: { netQty: true },
      });
      return Number(agg._sum.netQty ?? 0);
    })(),
    // This week's packaging (total pic).
    (async () => {
      const now = new Date();
      const dow = (now.getUTCDay() + 6) % 7;
      const weekStart = new Date(now.getTime() - dow * 86_400_000);
      weekStart.setUTCHours(0, 0, 0, 0);
      const agg = await prisma.packagingEntry.aggregate({
        where: { entryDate: { gte: weekStart } },
        _sum: { totalPic: true },
      });
      return Number(agg._sum.totalPic ?? 0);
    })(),
  ]);

  const can = (code: string) => perms.has(code);

  const cards = [
    { label: t("kpiWeekSheets"), value: <Num value={weekSheets} />, href: can("agent.read") ? "/agents" : null, danger: false },
    { label: t("kpiLowStock"), value: <Num value={low} />, href: can("stock.read") ? "/stock/raw" : null, danger: low > 0 },
    { label: t("kpiWeekNet"), value: <Num value={weekNet} />, href: can("agent.read") ? "/agents" : null, danger: false },
    { label: t("kpiWeekPic"), value: <Num value={weekPic} />, href: null, danger: false },
  ];

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("welcome", { name: session?.user?.name ?? "" })}
        </h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const inner = (
            <div className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/40">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">{c.label}</div>
              <div
                className={`mt-2 font-mono text-3xl font-semibold ${c.danger ? "text-destructive" : ""}`}
              >
                {c.value}
              </div>
            </div>
          );
          return c.href ? (
            <Link key={c.label} href={c.href} className="block">
              {inner}
            </Link>
          ) : (
            <div key={c.label}>{inner}</div>
          );
        })}
      </div>

      {/* Role + account summary (kept compact) */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">{t("roleCard")}</div>
          <p className="mt-1 text-lg font-semibold">
            {session?.user?.name} — {perms.has("user.manage") ? t("roleAdmin") : t("roleStaff")}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">
            {t("permissionsCard")}
          </div>
          <p className="mt-1 text-lg font-semibold">{t("permissionCount", { count: perms.size })}</p>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">{t("comingSoon")}</p>
    </div>
  );
}
