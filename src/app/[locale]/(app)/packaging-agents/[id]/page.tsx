import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { Badge, StatCard } from "@/components";
import { FilterBar, type FilterField } from "@/components/stock/filter-bar";
import { AssignmentsTable } from "@/components/stock/assignments-table";
import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countAssignments, listAssignments } from "@/server/stock/assignments";

import { EntriesPanel } from "../../packaging/entries-panel";
import { PackagingAgentDialog } from "../packaging-agent-dialog";

export const metadata = { robots: { index: false, follow: false } };

/**
 * THE packaging agent's statement (client request 2026-12-21, reworked
 * 2026-12-22): the second half of the merged Packaging agents menu, in the
 * shape `/agents/[id]` already uses - the list's "Open statement" button
 * opens this page, and the sidebar never shows a second entry.
 *
 * Two tabs, URL-synced like every other reworked menu:
 *
 *   work      (default) this agent's assignments - who holds what, open
 *                      first, behind a status/range/search filter + pager;
 *   entries          the agent's OWN daily packaging entries (client request
 *                      2026-12-22): the register moved here from the module
 *                      landing page, in place of the old Receipts tab. The
 *                      form, filters and history are the EntriesPanel's; the
 *                      rows, the one-per-day rule and the running balance
 *                      are all scoped to THIS agent.
 *
 * The header carries the workload at a glance (assignments / still open /
 * receipts) so nobody opens a tab to find out where things stand.
 *
 * Nothing is computed here: it reads rows and renders them.
 */
const TABS = ["work", "entries"] as const;
type Tab = (typeof TABS)[number];

type Sp = {
  tab?: string;
  page?: string;
  q?: string;
  fstatus?: string;
  ffrom?: string;
  fto?: string;
  edit?: string;
  msg?: string;
  err?: string;
  [key: string]: string | string[] | undefined;
};

/** Every code the entry actions and the agent dialogs can emit. An unknown
 *  code shows nothing rather than an unrelated sentence. */
const MSGS: Record<string, string> = {
  created: "entryCreated",
  corrected: "entryCorrected",
  agentCreated: "agentSaved",
  agentUpdated: "agentUpdated",
  agentActivated: "agentActivated",
  agentDeactivated: "agentDeactivated",
};
const ERRS: Record<string, string> = {
  date: "errDate",
  qty: "errQty",
  not_found: "errNotFound",
  agent: "errAgentMissing",
  dup: "errAgentDup",
  missing: "errAgentMissing",
  bad_input: "errAgentInput",
  conversion: "errConversion",
  output: "errOutput",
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
  const userId = session?.user?.id ?? "";
  const [canManage, canEntry, canCorrect, canConfigure] = await Promise.all([
    hasPermission(userId, "agent.manage"),
    hasPermission(userId, "packaging.entry"),
    hasPermission(userId, "data.correct"),
    hasPermission(userId, "settings.manage"),
  ]);

  // --- the URL: tab + filters + that tab's pager ---------------------------
  const tab: Tab = sp.tab === "entries" ? "entries" : "work";
  const q = str(sp.q).trim();
  const fstatus = sp.fstatus === "open" || sp.fstatus === "completed" ? sp.fstatus : undefined;
  const fromIso = str(sp.ffrom);
  const toIso = str(sp.fto);
  const from = day(fromIso, false);
  const to = day(toIso, true);
  const page = pageNum(sp);

  /**
   * This page's URL. Filters ride along everywhere (so switching tabs never
   * loses a search); the pager only survives on its OWN tab. `edit` never
   * rides - Save and Cancel both land on `returnTo`, which drops it.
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
  const [assignmentCount, openCount, receiptCount, assignments, total] = await Promise.all([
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

  // --- banners (entry saves and agent-dialog saves both land here) --------
  const msgText = sp.msg && MSGS[str(sp.msg)] ? t(MSGS[str(sp.msg)] as "entryCreated") : null;
  const errText = sp.err && ERRS[str(sp.err)] ? t(ERRS[str(sp.err)] as "errQty") : null;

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
            {tb === "work" ? t("tabAssignments") : t("tabEntries")}
          </Link>
        ))}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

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
          <EntriesPanel
            agentId={id}
            sp={sp}
            canEntry={canEntry}
            canCorrect={canCorrect}
            canConfigure={canConfigure}
          />
        </>
      )}
    </div>
  );
}
