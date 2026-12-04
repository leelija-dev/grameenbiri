"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { enqueueReport, processPendingJobs, type ReportFormat } from "@/server/jobs";
import { getReport } from "@/server/reports";

export async function requestReportAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  // Generation AND download are export-gated (PLAN §6: admin-decided).
  await requirePermission(session.user.id, "report.export");
  const locale = await getLocale();

  const reportKey = String(formData.get("reportKey") ?? "");
  const format = (String(formData.get("format") ?? "xlsx") === "pdf" ? "pdf" : "xlsx") as ReportFormat;
  const def = getReport(reportKey);
  if (!def) redirect(`${localizeHref("/reports", locale)}?err=unknown`);

  const params: Record<string, string> = {};
  for (const key of ["from", "to", "recordId", "agentId", "weekStart"]) {
    const v = String(formData.get(key) ?? "").trim();
    if (v) params[key] = v;
  }
  for (const need of def.needs) {
    if (!params[need]) redirect(`${localizeHref("/reports", locale)}?err=unknown`);
  }

  try {
    await enqueueReport({ reportKey, params, format, actorId: session.user.id });
    // Inline drain: our data volumes render fast; the cron endpoint is the
    // retry safety net for failures / jobs enqueued while the app slept.
    await processPendingJobs(3);
  } catch {
    // Enqueue succeeded or failed - either way the jobs list shows state.
  }
  redirect(`${localizeHref("/reports", locale)}?msg=queued`);
}
