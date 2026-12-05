import { redirect } from "next/navigation";

import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getEffectivePermissions } from "@/lib/permissions";
import { Link } from "@/i18n/navigation";
import { Num } from "@/components/num";

/**
 * Dashboard KPIs (PLAN M2): four cheap counts/sums every role sees, plus
 * quick links. The full books×weeks navigator lives on /registers.
 */
export default async function DashboardPage() {
  const t = await getTranslations("Dashboard");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  if (!userId) redirect("/login");

  const [perms, openWeeks, lowStock, weekNet, weekPic] = await Promise.all([
    getEffectivePermissions(userId),
    prisma.weeklyRecord.count({ where: { status: "open" } }),
    // Low stock: balances at/below the item's reorder level.
    prisma.$queryRaw<[{ c: bigint }]>`
        SELECT COUNT(*) AS c
        FROM StockBalance sb
        JOIN StockItem si ON si.id = sb.stockItemId
        WHERE si.reorderLevel IS NOT NULL
          AND si.deletedAt IS NULL
          AND si.isActive = 1
          AND sb.quantity <= si.reorderLevel`,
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
  const low = Number(lowStock[0]?.c ?? 0);

  const cards = [
    { label: t("kpiOpenWeeks"), value: <Num value={openWeeks} />, href: can("register.read") ? "/registers" : null, danger: false },
    { label: t("kpiLowStock"), value: <Num value={low} />, href: can("stock.read") ? "/stock" : null, danger: low > 0 },
    { label: t("kpiWeekNet"), value: <Num value={weekNet} />, href: can("register.read") ? "/registers" : null, danger: false },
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
