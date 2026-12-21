import { getLocale, getTranslations } from "next-intl/server";

import { Badge, Button, EmptyState, Input, Label, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { FileTextIcon, HandshakeIcon } from "@/icons";
import { localizeHref } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { prisma } from "@/lib/db";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { weekBounds } from "@/server/registers/formulas";
import { liveFootersForAgent } from "@/server/registers/records";
import {
  listSettlements,
  settlementFromChain,
  type SettlementResult,
} from "@/server/agents/settlement";
import {
  AgentReportError,
  buildAgentReport,
  type AgentReport,
} from "@/server/reports/agent-sheets";

import { SheetBlockView } from "./sheet-block";
import { SettlementBlock } from "./settlement-block";
export const metadata = { robots: { index: false, follow: false } };

/**
 * Agent report (client request, 2026-12-17): pick ANY agent + a week / month
 * / custom date range and read their register sheets in the spreadsheet's
 * layout, then download exactly that filtered view as Excel or PDF.
 *
 * Extended 2026-12-19: this page also carries every VISUAL the entry page
 * gave up - per-week settlement/DUE summary (live), the Settle action and
 * the settlement history - because the client wants /agents/[id] to be raw
 * data entry only.
 *
 * Filters live in the URL (agentId/from/to), so the view is shareable and the
 * export action receives the same params the page rendered - what you see is
 * what downloads. Presets are plain links; the form is a native GET, so the
 * whole page works without client JS.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDate = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export default async function AgentReportPage({
  searchParams,
}: {
  searchParams: Promise<{
    agentId?: string;
    from?: string;
    to?: string;
    msg?: string;
    err?: string;
    spage?: string;
  }>;
}) {
  const userId = await requirePagePermission("report.read");
  const t = await getTranslations("AgentReport");
  const ta = await getTranslations("Agents");
  const tr = await getTranslations("Registers");
  const sp = await searchParams;
  const canExport = await hasPermission(userId, "report.export");
  const canSettle = await hasPermission(userId, "agent.settlement_write");
  // Plain form POST (not a Server Action) - see download/route.ts for why.
  const downloadPath = localizeHref("/agent-report/download", await getLocale());

  const [agents, settings] = await Promise.all([
    prisma.agent.findMany({
      where: { deletedAt: null },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.appSetting.findUnique({ where: { id: "singleton" }, select: { weekStartDay: true } }),
  ]);

  // Default range: the current week (week start comes from app settings).
  const week = weekBounds(new Date(), settings?.weekStartDay ?? 1);
  const defaultFrom = iso(week.start);
  const defaultTo = iso(week.end);

  const agentId = sp.agentId ?? "";
  const rawFrom = sp.from ?? "";
  const rawTo = sp.to ?? "";
  const rangeGiven = Boolean(rawFrom || rawTo);
  const rangeValid =
    !rangeGiven || (ISO_DATE.test(rawFrom) && ISO_DATE.test(rawTo) && rawFrom <= rawTo);
  const from = rangeValid ? rawFrom || defaultFrom : rawFrom;
  const to = rangeValid ? rawTo || defaultTo : rawTo;

  let report: AgentReport | null = null;
  let agentErr = false;
  let rangeErr = false;
  if (agentId && rangeValid) {
    try {
      report = await buildAgentReport({ agentId, from, to });
    } catch (e) {
      if (e instanceof AgentReportError && e.code === "agent_not_found") agentErr = true;
      else if (e instanceof AgentReportError) rangeErr = true;
      else throw e;
    }
  }
  // const, so the narrowing survives inside the JSX callbacks below.
  const shown = report;

  // Settlement per block (live) + the history list - the visuals the entry
  // page gave up (client request 2026-12-19). ONE chain prices every block.
  const blockSettlements = new Map<string, SettlementResult>();
  if (shown) {
    try {
      const [chain, settledRows] = await Promise.all([
        liveFootersForAgent(shown.agent.id),
        prisma.agentSettlement.findMany({
          where: { agentId: shown.agent.id },
          select: { periodStart: true },
        }),
      ]);
      const settledSet = new Set(
        settledRows.map((r) => r.periodStart.toISOString().slice(0, 10)),
      );
      for (const b of shown.blocks) {
        blockSettlements.set(b.recordId, settlementFromChain(chain, b.weekStart, settledSet));
      }
    } catch {
      // A block the chain does not know: render it without a settlement
      // summary rather than failing the whole page.
    }
  }

  // Settlement history for THIS agent, whatever the range says (paginated).
  const hpage = pageNum(sp, "spage");
  let settlements: Awaited<ReturnType<typeof listSettlements>> = [];
  let settlementCount = 0;
  if (agentId && !agentErr) {
    [settlements, settlementCount] = await Promise.all([
      listSettlements(agentId, PAGE_SIZE, skipFor(hpage)),
      prisma.agentSettlement.count({ where: { agentId } }),
    ]);
  }

  // Outcome banners for the Settle action (which redirects back here).
  const settledMsg = sp.msg === "settled" ? ta("settled") : null;
  const settleErr =
    sp.err === "errSettleExists"
      ? ta("errSettleExists")
      : sp.err === "errAgentMissing"
        ? ta("errAgentMissing")
        : null;

  const errText = settleErr ?? (rangeErr || !rangeValid
    ? t("errDate")
    : sp.err === "gen"
      ? t("errGen")
      : sp.err === "date"
        ? t("errDate")
        : sp.err === "perm"
          ? t("exportNote")
          : agentErr
            ? t("errAgent")
            : null);

  // Presets: server-resolved date ranges as plain links (week start honours
  // the app setting; month ranges are calendar months in UTC).
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const presets = [
    { key: "week", label: t("presetWeek"), from: defaultFrom, to: defaultTo },
    { key: "month", label: t("presetMonth"), from: utcDate(y, m, 1), to: utcDate(y, m + 1, 0) },
    {
      key: "lastMonth",
      label: t("presetLastMonth"),
      from: utcDate(y, m - 1, 1),
      to: utcDate(y, m, 0),
    },
  ];
  const presetHref = (p: { from: string; to: string }) => {
    const qs = new URLSearchParams({ from: p.from, to: p.to });
    if (agentId) qs.set("agentId", agentId);
    return `/agent-report?${qs.toString()}`;
  };

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {settledMsg ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{settledMsg}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {/* Filters: preset links + a native GET form (agent, from, to) */}
      <form className="rounded-2xl border border-border bg-card p-5" method="get">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="ar-agent">{t("pickAgent")}</Label>
            <select
              id="ar-agent"
              name="agentId"
              defaultValue={agentId}
              className="h-10 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">{t("selectAgent")}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {`${a.code} — ${a.name}`}
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="ar-from">{t("from")}</Label>
            <Input id="ar-from" name="from" type="date" defaultValue={from} />
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="ar-to">{t("to")}</Label>
            <Input id="ar-to" name="to" type="date" defaultValue={to} />
          </div>

          <div className="flex items-end">
            <Button type="submit">{t("apply")}</Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {presets.map((p) => {
            const active = rangeValid && p.from === from && p.to === to;
            return (
              <Link
                key={p.key}
                href={presetHref(p)}
                aria-current={active ? "page" : undefined}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground"
                }`}
              >
                {p.label}
              </Link>
            );
          })}
        </div>
      </form>

      {!agentId ? (
        <EmptyState icon={HandshakeIcon} title={t("noAgent")} />
      ) : shown && shown.blocks.length > 0 ? (
        <>
          {/* Agent summary + the two download buttons for THIS filtered view */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-lg font-semibold">{shown.agent.name}</span>
              <Badge variant="outline">{shown.agent.code}</Badge>
              <span className="text-sm text-muted-foreground">
                {tr("payRate")}:{" "}
                <span className="font-mono text-foreground">
                  <Num value={shown.agent.payPerBiri} />
                </span>
              </span>
              <span className="font-mono text-sm text-muted-foreground">
                {shown.from} → {shown.to}
              </span>
            </div>

            {canExport ? (
              <div className="flex flex-wrap gap-2">
                {(["xlsx", "pdf"] as const).map((f) => (
                  <form key={f} method="post" action={downloadPath}>
                    <input type="hidden" name="agentId" value={shown.agent.id} />
                    <input type="hidden" name="from" value={from} />
                    <input type="hidden" name="to" value={to} />
                    <input type="hidden" name="format" value={f} />
                    <Button type="submit" variant={f === "xlsx" ? "default" : "outline"}>
                      {f === "xlsx" ? t("downloadExcel") : t("downloadPdf")}
                    </Button>
                  </form>
                ))}
              </div>
            ) : (
              <p className="max-w-64 text-xs text-muted-foreground">{t("exportNote")}</p>
            )}
          </div>

          {shown.blocks.map((b) => {
            const settlement = blockSettlements.get(b.recordId);
            return (
              <div key={b.recordId} className="flex flex-col gap-4">
                <SheetBlockView
                  block={b}
                  materials={shown.materials}
                  agentName={shown.agent.name}
                />
                {settlement ? (
                  <SettlementBlock
                    settlement={settlement}
                    agentId={shown.agent.id}
                    from={from}
                    to={to}
                    canSettle={canSettle}
                  />
                ) : null}
              </div>
            );
          })}
        </>
      ) : (
        <EmptyState icon={FileTextIcon} title={t("noData")} />
      )}

      {/* ---- Settlement history (per agent, whatever the range says) ----- */}
      {agentId && !agentErr ? (
        <section className="rounded-2xl border border-primary/40 bg-card p-5">
          <h2 className="mb-3 font-semibold">{ta("settlementsHistory")}</h2>
          {settlements.length === 0 ? (
            <p className="text-sm text-muted-foreground">{ta("noSettlements")}</p>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 pr-3">{ta("colPeriod")}</th>
                      <th className="py-2 pr-3 text-right">{ta("colExpected")}</th>
                      <th className="py-2 pr-3 text-right">{ta("colActual")}</th>
                      <th className="py-2 pr-3 text-right">{ta("colCarry")}</th>
                      <th className="py-2 pr-3 text-right">{ta("settlementHapta")}</th>
                      <th className="py-2 text-right">{ta("settlementDues")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settlements.map((s) => (
                      <tr key={s.id} className="border-b border-border/40 last:border-0">
                        <td className="py-2 pr-3 font-mono text-xs">
                          {s.periodStart.toISOString().slice(0, 10)}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">
                          <Num value={Number(s.expectedBiri)} />
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">
                          <Num value={Number(s.actualBiri)} />
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">
                          <Num value={Number(s.carryOutShortfall)} />
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">
                          ₹<Num value={Number(s.amount)} />
                        </td>
                        <td className="py-2 text-right font-mono">
                          ₹<Num value={Number(s.dues)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex flex-col gap-3 md:hidden">
                {settlements.map((s) => (
                  <MobileCard
                    key={s.id}
                    title={
                      <span className="font-mono">{s.periodStart.toISOString().slice(0, 10)}</span>
                    }
                    fields={[
                      { label: ta("colExpected"), value: <Num value={Number(s.expectedBiri)} /> },
                      { label: ta("colActual"), value: <Num value={Number(s.actualBiri)} /> },
                      {
                        label: ta("colCarry"),
                        value: <Num value={Number(s.carryOutShortfall)} />,
                      },
                      {
                        label: ta("settlementHapta"),
                        value: (
                          <>
                            ₹<Num value={Number(s.amount)} />
                          </>
                        ),
                      },
                      {
                        label: ta("settlementDues"),
                        value: (
                          <>
                            ₹<Num value={Number(s.dues)} />
                          </>
                        ),
                      },
                    ]}
                  />
                ))}
              </ul>
            </>
          )}
          <Pagination
            page={hpage}
            total={settlementCount}
            pageSize={PAGE_SIZE}
            params={sp}
            param="spage"
          />
        </section>
      ) : null}
    </div>
  );
}
