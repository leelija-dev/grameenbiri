import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { Badge, MobileCard, Pagination, StatCard } from "@/components";
import { Num } from "@/components/num";
import { FilterBar, type FilterField } from "@/components/stock/filter-bar";
import { AssignmentsTable } from "@/components/stock/assignments-table";
import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countAssignments, listAssignments } from "@/server/stock/assignments";

import { PackagingAgentDialog } from "../packaging-agent-dialog";

export const metadata = { robots: { index: false, follow: false } };

/**
 * THE packaging agent's statement (client request 2026-12-21): the second
 * half of the merged Packaging agents menu, in the shape `/agents/[id]`
 * already uses - the list's "Open statement" button opens this page, and the
 * sidebar never shows a second entry.
 *
 * Two tabs, URL-synced like every other reworked menu:
 *
 *   work      (default) this agent's assignments - who holds what, open
 *                      first, behind a status/range/search filter + pager;
 *   receipts          what came back from them (read-only history of the
 *                      batch receipts; the flow that CREATED them is gone,
 *                      so there is no form here).
 *
 * The header carries the workload at a glance (assignments / still open /
 * receipts) so nobody opens a tab to find out where things stand.
 *
 * Nothing is computed here: it reads rows and renders them.
 */
const TABS = ["work", "receipts"] as const;
type Tab = (typeof TABS)[number];

type Sp = {
  tab?: string;
  page?: string;
  q?: string;
  fstatus?: string;
  ffrom?: string;
  fto?: string;
  msg?: string;
  err?: string;
  [key: string]: string | string[] | undefined;
};

/** Single value out of a search param (Next may hand back an array). */
function str(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/** `YYYY-MM-DD` → Date; absent or garbage → null (the filter drops). */
function day(v: string | undefined, end: boolean): Date | null {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  if (end) d.setHours(23, 59, 59, 999);
  return d;
}

export default async function PackagingAgentStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Sp>;
}) {
  await requirePagePermission("packaging.read");

  const t = await getTranslations("Packaging");
  const tr = await getTranslations("Stock");
  const { id } = await params;
  const sp = await searchParams;

  const agent = await prisma.packagingAgent.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, code: true, name: true, phone: true, isActive: true },
  });
  if (!agent) redirect("/packaging-agents");

  const session = await auth();
  const canManage = session?.user?.id
    ? await hasPermission(session.user.id, "agent.manage")
    : false;

  // --- the URL: tab + filters + that tab's pager ---------------------------
  const tab: Tab = sp.tab === "receipts" ? "receipts" : "work";
  const q = str(sp.q).trim();
  const fstatus = sp.fstatus === "open" || sp.fstatus === "completed" ? sp.fstatus : undefined;
  const fromIso = str(sp.ffrom);
  const toIso = str(sp.fto);
  const from = day(fromIso, false);
  const to = day(toIso, true);
  const page = pageNum(sp);

  /**
   * This page's URL. Filters ride along everywhere (so switching tabs never
   * loses a search); the pager only survives on its OWN tab.
   */
  function hrefFor(target: Tab, opts: { keepPage?: boolean; dropFilters?: boolean } = {}) {
    const p = new URLSearchParams();
    if (!opts.dropFilters) {
      if (q) p.set("q", q);
      if (fstatus) p.set("fstatus", fstatus);
      if (fromIso) p.set("ffrom", fromIso);
      if (toIso) p.set("fto", toIso);
    }
    if (target !== "work") p.set("tab", target);
    if (opts.keepPage && target === tab && page > 1) p.set("page", String(page));
    const qs = p.toString();
    return `/packaging-agents/${id}${qs ? `?${qs}` : ""}`;
  }
  const returnTo = hrefFor(tab, { keepPage: true });
  const clearHref = hrefFor(tab, { dropFilters: true });

  // --- only what the active tab needs --------------------------------------
  const [assignmentCount, openCount, receiptCount, assignments, total, receipts, receiptTotal] =
    await Promise.all([
      prisma.biriAssignment.count({ where: { packagingAgentId: id } }),
      prisma.biriAssignment.count({ where: { packagingAgentId: id, status: "open" } }),
      prisma.packagingBatchReceipt.count({ where: { packagingAgentId: id } }),
      tab === "work"
        ? listAssignments(PAGE_SIZE, skipFor(page), {
            packagingAgentId: id,
            ...(fstatus ? { status: fstatus } : {}),
            ...(from ? { from } : {}),
            ...(to ? { to } : {}),
            ...(q ? { q } : {}),
          })
        : Promise.resolve([]),
      tab === "work"
        ? countAssignments({
            packagingAgentId: id,
            ...(fstatus ? { status: fstatus } : {}),
            ...(from ? { from } : {}),
            ...(to ? { to } : {}),
            ...(q ? { q } : {}),
          })
        : Promise.resolve(0),
      tab === "receipts"
        ? prisma.packagingBatchReceipt.findMany({
            where: { packagingAgentId: id },
            orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
            take: PAGE_SIZE,
            skip: skipFor(page),
            include: {
              stockItem: { select: { code: true, nameEn: true } },
              warehouse: { select: { code: true } },
              enteredBy: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      tab === "receipts"
        ? prisma.packagingBatchReceipt.count({ where: { packagingAgentId: id } })
        : Promise.resolve(0),
    ]);

  const filterFields: FilterField[] = [
    {
      type: "select",
      name: "fstatus",
      label: tr("colStatus"),
      value: fstatus ?? "",
      options: [
        { value: "open", label: tr("statusOpen") },
        { value: "completed", label: tr("statusCompleted") },
      ],
    },
    { type: "date", name: "ffrom", label: tr("filterFrom"), value: fromIso },
    { type: "date", name: "fto", label: tr("filterTo"), value: toIso },
    {
      type: "text",
      name: "q",
      label: tr("filterSearch"),
      value: q,
      placeholder: tr("searchPlaceholder"),
    },
  ];

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <Link href="/packaging-agents" className="text-sm text-muted-foreground hover:underline">
          ← {t("agentsTitle")}
        </Link>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            {agent.name}{" "}
            <span className="font-mono text-base text-muted-foreground">({agent.code})</span>
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {agent.phone ? (
              <span className="font-mono text-sm text-muted-foreground">{agent.phone}</span>
            ) : null}
            <Badge variant={agent.isActive ? "secondary" : "outline"}>
              {agent.isActive ? t("statusActive") : t("statusInactive")}
            </Badge>
            {canManage ? (
              <PackagingAgentDialog
                returnTo={returnTo}
                agent={{
                  id: agent.id,
                  code: agent.code,
                  name: agent.name,
                  phone: agent.phone,
                }}
              />
            ) : null}
          </div>
        </div>
      </div>

      {/* Workload at a glance - the numbers the list already shows per row. */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label={t("colAssignments")} value={assignmentCount} />
        <StatCard label={t("colOpen")} value={openCount} />
        <StatCard label={t("colReceipts")} value={receiptCount} />
      </div>

      {/* Tabs: one section at a time, straight from the URL */}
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
            {tb === "work" ? t("tabAssignments") : t("tabReceipts")}
          </Link>
        ))}
      </div>

      {tab === "work" ? (
        <>
          <FilterBar
            tab={tab}
            fields={filterFields}
            clearHref={clearHref}
            labels={{ all: tr("filterAll"), apply: tr("filterApply"), clear: tr("filterClear") }}
          />
          <h2 className="text-lg font-semibold">{t("tabAssignments")}</h2>
          <AssignmentsTable
            rows={assignments}
            total={total}
            page={page}
            params={sp}
            param="page"
            showAgent={false}
            empty={t("noAssignments")}
          />
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold">{t("tabReceipts")}</h2>
          {receipts.length === 0 ? (
            <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
              {t("noReceipts")}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-3">{t("colEntryDate")}</th>
                      <th className="px-4 py-3">{t("colBatchNo")}</th>
                      <th className="px-4 py-3">{tr("colItem")}</th>
                      <th className="px-4 py-3">{tr("colWarehouse")}</th>
                      <th className="px-4 py-3 text-right">{tr("colQty")}</th>
                      <th className="px-4 py-3">{tr("colNote")}</th>
                      <th className="px-4 py-3">{tr("colBy")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipts.map((r) => (
                      <tr key={r.id} className="border-b border-border/50 last:border-0">
                        <td className="whitespace-nowrap px-4 py-2.5">
                          {r.entryDate.toISOString().slice(0, 10)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs">{r.batchNo ?? "—"}</td>
                        <td className="px-4 py-2.5">
                          <span className="font-mono text-xs text-muted-foreground">
                            {r.stockItem.code}
                          </span>{" "}
                          {r.stockItem.nameEn}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs">{r.warehouse.code}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          <Num value={Number(r.quantity)} />
                        </td>
                        <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                          {r.note ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground">
                          {r.enteredBy?.name ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="flex flex-col gap-3 md:hidden">
                {receipts.map((r) => (
                  <MobileCard
                    key={r.id}
                    title={r.entryDate.toISOString().slice(0, 10)}
                    meta={<span className="font-mono">{r.batchNo ?? "—"}</span>}
                    fields={[
                      { label: tr("colItem"), value: `${r.stockItem.code} · ${r.stockItem.nameEn}` },
                      { label: tr("colWarehouse"), value: r.warehouse.code },
                      {
                        label: tr("colQty"),
                        value: <Num value={Number(r.quantity)} />,
                      },
                      { label: tr("colNote"), value: r.note ?? "—", full: true },
                    ]}
                  />
                ))}
              </ul>

              <Pagination page={page} total={receiptTotal} pageSize={PAGE_SIZE} params={sp} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
