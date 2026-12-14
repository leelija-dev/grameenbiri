import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { getReport, type ReportSheet } from "@/server/reports";
import { renderExcel } from "@/server/reports/excel";
import { renderPdf } from "@/server/reports/pdf";

/**
 * Report job queue (PLAN §5.7 / M9 / §3 constraint 1).
 *
 * The page enqueues + tries an inline drain (our data volumes render in
 * well under a second); the Hostinger cron endpoint re-drains anything left
 * (retries after failures, jobs enqueued while the app slept). Generated
 * bytes live in the DB - the hosting filesystem is wiped on redeploy.
 */

const EXPIRY_DAYS = 7;

export class JobError extends Error {
  constructor(public code: "missing" | "forbidden" | "expired") {
    super(code);
    this.name = "JobError";
  }
}

export type ReportFormat = "xlsx" | "pdf";

function fileExt(format: ReportFormat): string {
  return format === "pdf" ? "pdf" : "xlsx";
}

export async function enqueueReport(input: {
  reportKey: string;
  params: Record<string, string>;
  format: ReportFormat;
  actorId: string;
}): Promise<{ jobId: string }> {
  const def = getReport(input.reportKey);
  if (!def) throw new JobError("missing");

  const job = await prisma.jobQueue.create({
    data: {
      kind: "report",
      params: {
        reportKey: input.reportKey,
        format: input.format,
        params: input.params,
        label: input.format === "pdf" ? def.labelEn : def.labelEn,
        labelBn: def.labelBn,
      } as object,
      requestedById: input.actorId,
    },
    select: { id: true },
  });

  await recordAudit({
    accountId: input.actorId,
    action: "report_requested",
    entity: "job_queue",
    entityId: job.id,
    after: { reportKey: input.reportKey, format: input.format, params: input.params },
  });
  return { jobId: job.id };
}

type JobParams = {
  reportKey: string;
  format: ReportFormat;
  params: Record<string, string>;
  label?: string;
  labelBn?: string;
};

/** Drain pending report jobs. Returns a summary (cron + inline both use it). */
export async function processPendingJobs(limit = 5): Promise<{ done: number; failed: number }> {
  const pending = await prisma.jobQueue.findMany({
    where: { kind: "report", status: "pending", runAfter: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  let done = 0;
  let failed = 0;
  for (const job of pending) {
    const p = job.params as unknown as JobParams;
    try {
      // Claim first (guards against a second concurrent drainer).
      const claimed = await prisma.jobQueue.updateMany({
        where: { id: job.id, status: "pending" },
        data: { status: "running", startedAt: new Date(), attempts: { increment: 1 } },
      });
      if (claimed.count === 0) continue;

      const def = getReport(p.reportKey);
      if (!def) throw new Error(`unknown report: ${p.reportKey}`);
      const sheet: ReportSheet = await def.fetch(p.params ?? {});
      const bytes = p.format === "pdf" ? await renderPdf(sheet) : await renderExcel(sheet);
      const ext = fileExt(p.format ?? "xlsx");
      const fileName = `${p.reportKey}-${new Date().toISOString().slice(0, 10)}.${ext}`;

      await prisma.jobQueue.update({
        where: { id: job.id },
        data: {
          status: "done",
          finishedAt: new Date(),
          // Uint8Array.from copies into a plain ArrayBuffer-backed view
          // (Node 24's Buffer is ArrayBufferLike, which Prisma rejects).
          resultBytes: Uint8Array.from(bytes),
          resultFileName: fileName,
          resultExpiresAt: new Date(Date.now() + EXPIRY_DAYS * 86_400_000),
          error: null,
        },
      });
      done += 1;
    } catch (err) {
      failed += 1;
      const message = err instanceof Error ? err.message.slice(0, 1000) : "unknown";
      await prisma.jobQueue
        .update({
          where: { id: job.id },
          data: { status: "failed", finishedAt: new Date(), error: message },
        })
        .catch(() => undefined);
      console.error("[reports] job failed", job.id, message);
    }
  }
  return { done, failed };
}

/** Drop expired payloads (cron calls this daily). */
export async function cleanupExpiredJobs(): Promise<number> {
  const res = await prisma.jobQueue.deleteMany({
    where: { kind: "report", resultExpiresAt: { lt: new Date() } },
  });
  return res.count;
}

export async function listReportJobs(take = 30, skip = 0) {
  return prisma.jobQueue.findMany({
    where: { kind: "report" },
    orderBy: { createdAt: "desc" },
    take,
    skip,
    include: { requestedBy: { select: { name: true } } },
  });
}

/** Load a finished job's file for download (caller checks permission). */
export async function getDownloadableJob(id: string) {
  const job = await prisma.jobQueue.findUnique({ where: { id } });
  if (!job || job.status !== "done" || !job.resultBytes) throw new JobError("missing");
  if (job.resultExpiresAt && job.resultExpiresAt < new Date()) throw new JobError("expired");
  const p = job.params as unknown as JobParams;
  return {
    bytes: Buffer.from(job.resultBytes),
    fileName: job.resultFileName ?? `report.${fileExt(p.format ?? "xlsx")}`,
    mime:
      (p.format ?? "xlsx") === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
}
