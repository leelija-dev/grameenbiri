import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { enqueueReport, processPendingJobs, type ReportFormat } from "@/server/jobs";

/**
 * Plain form-POST endpoint behind the report page's Excel/PDF buttons.
 *
 * Deliberately NOT a Server Action: an action's redirect makes Next's client
 * router `pushState` the download URL, but the attachment aborts the actual
 * navigation - the document URL then points at /reports/download/... while
 * the page still shows the report, so the NEXT form posts to that URL and
 * gets a 405 (observed in the e2e trace,2026-12-17). A classic form POST
 * that302s to the attachment never commits either, but nothing ever moves
 * the URL - so both buttons keep working and no client JS is needed.
 *
 * Generation AND download are report.export gated (PLAN §6: admin-decided).
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(
  req: Request,
  ctx: { params: Promise<{ locale: string }> },
): Promise<never> {
  const { locale } = await ctx.params;
  const session = await auth();
  if (!session?.user?.id) redirect(localizeHref("/login", locale));

  const back = localizeHref("/agent-report", locale);
  if (!(await hasPermission(session.user.id, "report.export"))) {
    redirect(`${back}?err=perm`);
  }

  const form = await req.formData();
  const agentId = String(form.get("agentId") ?? "").trim();
  const from = String(form.get("from") ?? "").trim();
  const to = String(form.get("to") ?? "").trim();
  const format: ReportFormat =
    String(form.get("format") ?? "xlsx") === "pdf" ? "pdf" : "xlsx";
  const qs = `agentId=${encodeURIComponent(agentId)}&from=${from}&to=${to}`;

  if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || from > to) {
    redirect(`${back}?err=date`);
  }
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, deletedAt: null },
    select: { id: true },
  });
  if (!agent) redirect(`${back}?${qs}&err=agent`);

  // redirect() throws NEXT_REDIRECT - it must stay OUTSIDE the catch below.
  let jobId: string | null = null;
  try {
    const queued = await enqueueReport({
      reportKey: "agent_sheets",
      params: { agentId, from, to },
      format,
      actorId: session.user.id,
    });
    jobId = queued.jobId;
    await processPendingJobs(3); // inline render; cron is the retry safety net
  } catch {
    jobId = null;
  }

  if (jobId) {
    const job = await prisma.jobQueue.findUnique({
      where: { id: jobId },
      select: { status: true },
    });
    if (job?.status === "done") {
      redirect(localizeHref(`/reports/download/${jobId}`, locale));
    }
  }
  redirect(`${back}?${qs}&err=gen`);
}
