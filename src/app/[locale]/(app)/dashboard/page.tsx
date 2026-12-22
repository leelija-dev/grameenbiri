import { redirect } from "next/navigation";

import { getLocale, getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getEffectivePermissions } from "@/lib/permissions";
import { countLowStockItems, listLowStockItems, type LowStockRow } from "@/server/stock/items";
import { Link } from "@/i18n/navigation";
import { Num } from "@/components/num";

/**
 * Dashboard (PLAN M2, rebuilt 2026-12-22 against the current module layout).
 *
 * Everything here is READ-ONLY and permission-aware: a query whose result the
 * user may not see is not run at all (audit rows for a non-admin, payments
 * without `payment.read`, ...), and a KPI the user cannot open renders
 * without a link instead of bouncing them off a guarded page.
 *
 * Cheap aggregates only - every query is a count/sum over an indexed column,
 * all issued in ONE Promise.all so the page costs a single round trip.
 */
export default async function DashboardPage() {
  const t = await getTranslations("Dashboard");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  if (!userId) redirect("/login");

  const locale = await getLocale();
  const dateLocale = locale === "bn" ? "bn-BD" : "en-GB";

  const now = new Date();
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const dow = (now.getUTCDay() + 6) % 7; // Monday-based
  const weekStart = new Date(now.getTime() - dow * 86_400_000);
  weekStart.setUTCHours(0, 0, 0, 0);
  const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000);

  const perms = await getEffectivePermissions(userId);
  const can = (code: string) => perms.has(code);

  const [
    weekSheets,
    lowCount,
    weekNet,
    weekPic,
    weekPayments,
    activeAgents,
    lowItems,
    activity,
  ] = await Promise.all([
    // Sheets open for the CURRENT week (weeks never freeze, so the useful
    // number is how many are in progress).
    prisma.weeklyRecord.count({
      where: { weekStart: { lte: now }, weekEnd: { gte: today } },
    }),
    can("stock.read") ? countLowStockItems() : Promise.resolve(0),
    // This week's production (net) across all books.
    prisma.registerDailyEntry
      .aggregate({ where: { entryDate: { gte: weekStart } }, _sum: { netQty: true } })
      .then((a) => Number(a._sum.netQty ?? 0)),
    // This week's packaging (total pic).
    prisma.packagingEntry
      .aggregate({ where: { entryDate: { gte: weekStart } }, _sum: { totalPic: true } })
      .then((a) => Number(a._sum.totalPic ?? 0)),
    // This week's money out, by paidOn (the indexed date column).
    can("payment.read")
      ? prisma.paymentRecord
          .aggregate({
            where: { paidOn: { gte: weekStart, lt: weekEnd } },
            _sum: { amount: true },
          })
          .then((a) => Number(a._sum.amount ?? 0))
      : Promise.resolve(0),
    can("agent.read")
      ? prisma.agent.count({ where: { isActive: true, deletedAt: null } })
      : Promise.resolve(0),
    can("stock.read") ? listLowStockItems(5) : Promise.resolve([] as LowStockRow[]),
    can("audit.read")
      ? prisma.auditLog.findMany({
          orderBy: { createdAt: "desc" },
          take: 5,
          include: { account: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);

  const cards = [
    {
      label: t("kpiWeekSheets"),
      value: weekSheets,
      href: can("agent.read") ? "/agents" : null,
      danger: false,
    },
    // The KPI keeps landing on /stock/raw's default Balance tab: e2e
    // (12-raw-tabs) pins that target.
    {
      label: t("kpiLowStock"),
      value: lowCount,
      href: can("stock.read") ? "/stock/raw" : null,
      danger: lowCount > 0,
    },
    {
      label: t("kpiWeekNet"),
      value: weekNet,
      href: can("report.read") ? "/agent-report" : can("agent.read") ? "/agents" : null,
      danger: false,
    },
    {
      label: t("kpiWeekPic"),
      value: weekPic,
      href: can("packaging.read") ? "/packaging-agents" : null,
      danger: false,
    },
    {
      label: t("kpiWeekPayments"),
      value: weekPayments,
      href: can("payment.read") ? "/payments" : null,
      danger: false,
    },
    {
      label: t("kpiAgents"),
      value: activeAgents,
      href: can("agent.read") ? "/agents" : null,
      danger: false,
    },
  ];

  // Shortcuts to the WRITE surface of each module, one per permission, so a
  // read-only user sees none of them. `/packaging` is a retired route (it
  // redirects), so packaging entry points at the packaging agents menu.
  const quickActions = [
    { label: t("qaEntry"), href: "/agents", perm: "register.entry" },
    { label: t("qaPurchase"), href: "/stock/raw?tab=purchase", perm: "stock.purchase" },
    { label: t("qaPayment"), href: "/payments", perm: "payment.write" },
  ].filter((a) => can(a.perm));

  const lowStockPanel = can("stock.read") ? (
    <section
      aria-labelledby="dash-low-stock"
      className="rounded-2xl border border-border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="dash-low-stock"
          className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
        >
          {t("lowStockTitle")}
        </h2>
        <Link href="/stock/items" className="text-sm text-primary hover:underline">
          {t("lowStockMore", { count: lowCount })}
        </Link>
      </div>
      {lowItems.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("lowStockEmpty")}</p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {lowItems.map((row) => (
            <li key={row.id}>
              <Link
                href="/stock/items"
                className="flex items-center justify-between gap-3 rounded-md px-1 py-2.5 text-sm hover:bg-muted/60"
              >
                <span className="min-w-0 truncate">
                  <span className="font-medium">
                    {locale === "bn" ? row.nameBn : row.nameEn}
                  </span>
                  <span className="ms-2 font-mono text-xs text-muted-foreground">{row.code}</span>
                </span>
                <span className="shrink-0 font-mono text-xs">
                  <span className={row.qty <= 0 ? "font-semibold text-destructive" : "text-destructive"}>
                    <Num value={row.qty} />
                  </span>
                  <span className="text-muted-foreground">
                    {" / "}
                    <Num value={row.reorderLevel} />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  ) : null;

  const activityPanel = can("audit.read") ? (
    <section
      aria-labelledby="dash-activity"
      className="rounded-2xl border border-border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="dash-activity"
          className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
        >
          {t("activityTitle")}
        </h2>
        <Link href="/admin/audit" className="text-sm text-primary hover:underline">
          {t("activityViewAll")}
        </Link>
      </div>
      {activity.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("activityEmpty")}</p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {activity.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0 truncate">
                <span className="font-medium">{e.action}</span>
                <span className="ms-2 text-muted-foreground">{e.entity}</span>
              </span>
              <span className="shrink-0 text-right text-xs text-muted-foreground">
                <span className="block">{e.account?.name ?? "—"}</span>
                <span className="block">{e.createdAt.toLocaleString(dateLocale)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  ) : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("welcome", { name: session?.user?.name ?? "" })}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          {now.toLocaleDateString(dateLocale, {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
          })}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => {
          const inner = (
            <div className="rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/40">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                {c.label}
              </div>
              <div
                className={`mt-2 font-mono text-3xl font-semibold ${c.danger ? "text-destructive" : ""}`}
              >
                <Num value={c.value} />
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

      {quickActions.length > 0 ? (
        <section aria-labelledby="dash-quick-actions">
          <h2
            id="dash-quick-actions"
            className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
          >
            {t("quickActionsTitle")}
          </h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {quickActions.map((a) => (
              <Link
                key={a.label}
                href={a.href}
                className="flex h-10 items-center rounded-lg border border-border bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:text-foreground"
              >
                {a.label}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {lowStockPanel || activityPanel ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {lowStockPanel}
          {activityPanel}
        </div>
      ) : null}

      {/* Role + account summary (kept compact) */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">
            {t("roleCard")}
          </div>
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
    </div>
  );
}
