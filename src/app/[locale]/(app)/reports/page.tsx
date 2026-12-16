import { Badge, MobileCard, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { prisma } from "@/lib/db";
import { listReportJobs } from "@/server/jobs";
import { REPORTS } from "@/server/reports";

import { ReportRequestForm } from "./request-form";

export const metadata = { robots: { index: false, follow: false } };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("report.read");

  const t = await getTranslations("Reports");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canExport, canRead] = await Promise.all([
    hasPermission(userId, "report.export"),
    hasPermission(userId, "report.read"),
  ]);

  const [jobs, records, agents, jobCount] = await Promise.all([
    listReportJobs(PAGE_SIZE, skipFor(page)),
    prisma.weeklyRecord.findMany({
      orderBy: { weekStart: "desc" },
      take: 100,
      include: { agent: { select: { name: true } }, registerBook: { select: { code: true } } },
    }),
    prisma.agent.findMany({
      where: { deletedAt: null },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.jobQueue.count({ where: { kind: "report" } }),
  ]);

  const msgText = msg === "queued" ? t("requested") : null;
  const errText =
    err === "perm"
      ? t("errPerm")
      : err === "unknown"
        ? t("errUnknown")
        : null;

  const statusLabel = (s: string) =>
    s === "done"
      ? t("statusDone")
      : s === "failed"
        ? t("statusFailed")
        : s === "running"
          ? t("statusRunning")
          : t("statusPending");

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("reportsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("reportsSubtitle")}</p>
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {canExport && canRead ? (
        <ReportRequestForm
          reports={REPORTS.map((r) => ({ key: r.key, label: `${r.labelBn} / ${r.labelEn}`, needs: r.needs }))}
          records={records.map((r) => ({
            id: r.id,
            label: `${r.registerBook ? `${r.registerBook.code} ` : ""}Sl.${r.recordCode} — ${r.agent.name} (${r.weekStart.toISOString().slice(0, 10)})`,
          }))}
          agents={agents.map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` }))}
          labels={{
            pickReport: t("pickReport"),
            pickFormat: t("pickFormat"),
            formatXlsx: t("formatXlsx"),
            formatPdf: t("formatPdf"),
            from: t("paramFrom"),
            to: t("paramTo"),
            record: t("paramRecord"),
            agent: t("paramAgent"),
            week: t("paramWeek"),
            generate: t("generate"),
            select: t("selectOption"),
          }}
        />
      ) : (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {t("errPerm")}
        </div>
      )}

      <div>
        <h2 className="mb-3 text-lg font-semibold">{t("jobsTitle")}</h2>
        {jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noJobs")}</p>
        ) : (
          <>
          <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">{t("colJob")}</th>
                  <th className="px-4 py-3">{t("colStatus")}</th>
                  <th className="px-4 py-3">{t("colCreated")}</th>
                  <th className="px-4 py-3">{t("colBy2")}</th>
                  <th className="px-4 py-3 text-right">{t("colAction")}</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => {
                  const p = j.params as { labelBn?: string; label?: string; format?: string };
                  const expired = j.resultExpiresAt !== null && j.resultExpiresAt < new Date();
                  return (
                    <tr key={j.id} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-2.5">
                        <span className="font-medium">{p.labelBn ?? p.label ?? j.kind}</span>
                        <span className="ml-2 text-xs uppercase text-muted-foreground">
                          {p.format ?? ""}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge
                          variant={
                            j.status === "done"
                              ? "default"
                              : j.status === "failed"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {statusLabel(j.status)}
                        </Badge>
                        {j.error ? (
                          <span className="ml-2 max-w-56 truncate align-middle text-xs text-destructive">
                            {j.error}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                        {j.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {j.requestedBy?.name ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {j.status === "done" && !expired && canExport ? (
                          <Link
                            href={`/reports/download/${j.id}`}
                            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                          >
                            {t("download")}
                          </Link>
                        ) : j.status === "done" && expired ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {jobs.map((j) => {
              const p = j.params as { labelBn?: string; label?: string; format?: string };
              const expired = j.resultExpiresAt !== null && j.resultExpiresAt < new Date();
              return (
                <MobileCard
                  key={j.id}
                  title={p.labelBn ?? p.label ?? j.kind}
                  meta={
                    p.format || j.error ? (
                      <>
                        {p.format ? <span className="uppercase">{p.format}</span> : null}
                        {p.format && j.error ? " · " : null}
                        {j.error ? <span className="text-destructive">{j.error}</span> : null}
                      </>
                    ) : undefined
                  }
                  badge={
                    <Badge
                      variant={
                        j.status === "done"
                          ? "default"
                          : j.status === "failed"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {statusLabel(j.status)}
                    </Badge>
                  }
                  fields={[
                    {
                      label: t("colCreated"),
                      value: (
                        <span className="text-xs font-normal text-muted-foreground">
                          {j.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                        </span>
                      ),
                    },
                    { label: t("colBy2"), value: j.requestedBy?.name ?? "—" },
                  ]}
                  actions={
                    j.status === "done" && !expired && canExport ? (
                      <Link
                        href={`/reports/download/${j.id}`}
                        className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                      >
                        {t("download")}
                      </Link>
                    ) : undefined
                  }
                />
              );
            })}
          </ul>
          </>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{t("expiredNote")}</p>
      </div>

      <Pagination page={page} total={jobCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
