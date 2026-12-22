import { getLocale, getTranslations } from "next-intl/server";

import { Badge, Button, EmptyState, Input, Label } from "@/components";
import { Num } from "@/components/num";
import { FileTextIcon, HandshakeIcon } from "@/icons";
import { localizeHref } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { weekBounds } from "@/server/registers/formulas";
import {
  AgentReportError,
  buildAgentReport,
  type AgentReport,
} from "@/server/reports/agent-sheets";

import { SheetBlockView } from "./sheet-block";
export const metadata = { robots: { index: false, follow: false } };

/**
 * Agent report (client request, 2026-12-17): pick ANY agent + a week / month
 * / custom date range and read their register sheets in the spreadsheet's
 * layout, then download exactly that filtered view as Excel or PDF.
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
    err?: string;
  }>;
}) {
  const userId = await requirePagePermission("report.read");
  const t = await getTranslations("AgentReport");
  const tr = await getTranslations("Registers");
  const sp = await searchParams;
  const canExport = await hasPermission(userId, "report.export");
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

  const errText = rangeErr || !rangeValid
    ? t("errDate")
    : sp.err === "gen"
      ? t("errGen")
      : sp.err === "date"
        ? t("errDate")
        : sp.err === "perm"
          ? t("exportNote")
          : agentErr
            ? t("errAgent")
            : null;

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

          {shown.blocks.map((b) => (
            <SheetBlockView
              key={b.recordId}
              block={b}
              materials={shown.materials}
              agentName={shown.agent.name}
            />
          ))}
        </>
      ) : (
        <EmptyState icon={FileTextIcon} title={t("noData")} />
      )}
    </div>
  );
}
