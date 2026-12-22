import { getTranslations } from "next-intl/server";
import { Badge, MobileCard, Pagination } from "@/components";

import { FilterBar, type FilterField } from "@/components/stock/filter-bar";
import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { listPackagingAgentsAdmin } from "@/server/packaging-agents";

import { EntriesPanel } from "../packaging/entries-panel";
import { setPackagingAgentActiveAction } from "./actions";
import { PackagingAgentDialog } from "./packaging-agent-dialog";
import { parsePackagingAgentsTab } from "./tab-config";
import { PackagingAgentsTabs } from "./tabs";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Packaging agents (client request 2026-12-21, merged the same day): the
 * module's ONE landing page - the sidebar has a single "Packaging agents"
 * entry where `/packaging` used to sit next to it, in the shape the Agents
 * menu already uses:
 *
 *   ?tab=agents  (default) the list: code/name/phone/status plus the
 *                          workload that matters day to day - total
 *                          assignments/receipts and what is still OPEN -
 *                          behind a search, with create/edit dialogs and an
 *                          activate/deactivate toggle per row (all gated by
 *                          agent.manage; seeing the page is packaging.read).
 *                          Every row carries "Open statement" → /packaging-agents/[id].
 *   ?tab=entries           the packaging register (the old /packaging page,
 *                          now a panel - it is company-wide, so it lives
 *                          here rather than inside one agent's statement).
 *
 * The server renders exactly ONE panel per URL and the tab bar is plain
 * links, so every tab is shareable and back/forward-safe.
 */
type Sp = {
  msg?: string;
  err?: string;
  tab?: string;
  page?: string;
  q?: string;
  [key: string]: string | string[] | undefined;
};

/** Single value out of a search param (Next may hand back an array). */
function str(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/** Every code the agent dialogs and the register's own actions can emit.
 *  An unknown code shows nothing rather than an unrelated sentence. */
const MSGS: Record<string, string> = {
  agentCreated: "agentSaved",
  agentUpdated: "agentUpdated",
  agentActivated: "agentActivated",
  agentDeactivated: "agentDeactivated",
  created: "entryCreated",
  corrected: "entryCorrected",
};
const ERRS: Record<string, string> = {
  dup: "errAgentDup",
  missing: "errAgentMissing",
  bad_input: "errAgentInput",
  date: "errDate",
  qty: "errQty",
  not_found: "errNotFound",
};

export default async function PackagingAgentsPage({
  searchParams,
}: {
  searchParams: Promise<Sp>;
}) {
  await requirePagePermission("packaging.read");

  const t = await getTranslations("Packaging");
  const sp = await searchParams;
  const { msg, err } = sp;
  const tab = parsePackagingAgentsTab(str(sp.tab));
  const page = pageNum(sp);
  const q = str(sp.q).trim();
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canManage, canEntry, canCorrect, canConfigure] = await Promise.all([
    hasPermission(userId, "agent.manage"),
    hasPermission(userId, "packaging.entry"),
    hasPermission(userId, "data.correct"),
    hasPermission(userId, "settings.manage"),
  ]);

  // Where every save/toggle lands: this view (tab + filters + pager kept).
  const base = new URLSearchParams();
  if (tab !== "agents") base.set("tab", tab);
  if (q) base.set("q", q);
  if (page > 1) base.set("page", String(page));
  const qs = base.toString();
  const returnTo = `/packaging-agents${qs ? `?${qs}` : ""}`;

  const msgText = msg && MSGS[msg] ? t(MSGS[msg] as "agentSaved") : null;
  const errText = err && ERRS[err] ? t(ERRS[err] as "errAgentDup") : null;

  // Only the list tab queries the list - the register fetches its own rows.
  const list = tab === "agents"
    ? await listPackagingAgentsAdmin({ q: q || undefined, take: PAGE_SIZE, skip: skipFor(page) })
    : null;

  const fields: FilterField[] = [
    {
      type: "text",
      name: "q",
      label: t("filterSearch"),
      value: q,
      placeholder: t("searchPlaceholder"),
    },
  ];

  const toggle = (row: NonNullable<typeof list>["rows"][number]) =>
    canManage ? (
      <form action={setPackagingAgentActiveAction} className="inline">
        <input type="hidden" name="id" value={row.id} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <input type="hidden" name="isActive" value={row.isActive ? "0" : "1"} />
        <button
          type="submit"
          className="h-8 rounded-md border border-border px-2.5 text-xs hover:border-primary/50"
        >
          {row.isActive ? t("deactivate") : t("activate")}
        </button>
      </form>
    ) : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {tab === "entries" ? t("packagingTitle") : t("agentsTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {tab === "entries" ? t("packagingSubtitle") : t("agentsSubtitle")}
          </p>
        </div>
        {tab === "agents" && canManage ? <PackagingAgentDialog returnTo={returnTo} /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      <PackagingAgentsTabs
        tab={tab}
        labels={{ agents: t("tabAgents"), entries: t("tabEntries") }}
      />

      {tab === "entries" ? (
        <EntriesPanel sp={sp} canEntry={canEntry} canCorrect={canCorrect} canConfigure={canConfigure} />
      ) : list ? (
        <>
          <FilterBar
            fields={fields}
            clearHref="/packaging-agents"
            labels={{ all: t("filterAll"), apply: t("filterApply"), clear: t("filterClear") }}
          />

          {list.rows.length === 0 ? (
            <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
              {t("noAgents")}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-3">{t("colCode")}</th>
                      <th className="px-4 py-3">{t("colName")}</th>
                      <th className="px-4 py-3">{t("colPhone")}</th>
                      <th className="px-4 py-3">{t("colStatus")}</th>
                      <th className="px-4 py-3 text-right">{t("colAssignments")}</th>
                      <th className="px-4 py-3 text-right">{t("colOpen")}</th>
                      <th className="px-4 py-3 text-right">{t("colReceipts")}</th>
                      <th className="px-4 py-3 text-right">{t("colActions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map((row) => (
                      <tr key={row.id} className="border-b border-border/50 last:border-0">
                        <td className="px-4 py-2.5 font-mono text-xs">{row.code}</td>
                        <td className="px-4 py-2.5 font-medium">{row.name}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                          {row.phone ?? "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={row.isActive ? "secondary" : "outline"}>
                            {row.isActive ? t("statusActive") : t("statusInactive")}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{row.assignmentCount}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {row.openCount > 0 ? (
                            <span className="font-semibold text-primary">{row.openCount}</span>
                          ) : (
                            0
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{row.receiptCount}</td>
                        <td className="px-4 py-2.5">
                          <span className="flex items-center justify-end gap-2">
                            {canManage ? (
                              <PackagingAgentDialog
                                returnTo={returnTo}
                                agent={{
                                  id: row.id,
                                  code: row.code,
                                  name: row.name,
                                  phone: row.phone,
                                }}
                              />
                            ) : null}
                            {toggle(row)}
                            <Link
                              href={`/packaging-agents/${row.id}`}
                              className="inline-block rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                            >
                              {t("openStatement")}
                            </Link>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="flex flex-col gap-3 md:hidden">
                {list.rows.map((row) => (
                  <MobileCard
                    key={row.id}
                    title={row.name}
                    meta={<span className="font-mono">{row.code}</span>}
                    badge={
                      <Badge variant={row.isActive ? "secondary" : "outline"}>
                        {row.isActive ? t("statusActive") : t("statusInactive")}
                      </Badge>
                    }
                    fields={[
                      { label: t("colPhone"), value: row.phone ?? "—" },
                      { label: t("colAssignments"), value: String(row.assignmentCount) },
                      { label: t("colOpen"), value: String(row.openCount) },
                      { label: t("colReceipts"), value: String(row.receiptCount) },
                    ]}
                    actions={
                      <>
                        {canManage ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <PackagingAgentDialog
                              returnTo={returnTo}
                              agent={{
                                id: row.id,
                                code: row.code,
                                name: row.name,
                                phone: row.phone,
                              }}
                            />
                            {toggle(row)}
                          </span>
                        ) : null}
                        <Link
                          href={`/packaging-agents/${row.id}`}
                          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                        >
                          {t("openStatement")}
                        </Link>
                      </>
                    }
                  />
                ))}
              </ul>

              <Pagination page={page} total={list.total} pageSize={PAGE_SIZE} params={sp} />
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
