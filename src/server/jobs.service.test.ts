import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  JobError,
  cleanupExpiredJobs,
  enqueueReport,
  getDownloadableJob,
  listReportJobs,
  processPendingJobs,
} from "@/server/jobs";

import { FIX, seedFixtures } from "../../test/service-fixtures";

/**
 * Service tests for the report job queue (PLAN §5.7 / M9).
 *
 * The queue exists because of Hostinger's 120s request cap: enqueue + drain,
 * with the cron endpoint re-draining whatever the inline attempt missed. These
 * tests run the real renderers, so they also prove an xlsx and a PDF actually
 * come out the other end.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  // JobQueue is not append-only; nothing else in the suite creates jobs.
  await prisma.jobQueue.deleteMany({});
});

const NO_PARAM_REPORTS = ["stock_balances", "audit_trail"];

async function enqueue(reportKey: string, format: "xlsx" | "pdf" = "xlsx") {
  return enqueueReport({ reportKey, params: {}, format, actorId: FIX.userId });
}

describe("enqueueReport", () => {
  it("rejects an unknown report key", async () => {
    await expect(enqueue("no_such_report")).rejects.toBeInstanceOf(JobError);
    await expect(enqueue("no_such_report")).rejects.toMatchObject({ code: "missing" });
  });

  it("creates a pending job and audits the request", async () => {
    const { jobId } = await enqueue("stock_balances");

    const job = await prisma.jobQueue.findUnique({ where: { id: jobId } });
    expect(job?.status).toBe("pending");
    expect(job?.attempts).toBe(0);
    expect(job?.resultBytes).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "report_requested", entityId: jobId },
    });
    expect(audit?.after).toMatchObject({ reportKey: "stock_balances", format: "xlsx" });
  });

  it("stores the report label for both scripts", async () => {
    const { jobId } = await enqueue("stock_balances", "pdf");
    const job = await prisma.jobQueue.findUnique({ where: { id: jobId } });
    const params = job?.params as { reportKey: string; format: string; labelBn: string };
    expect(params.reportKey).toBe("stock_balances");
    expect(params.format).toBe("pdf");
    expect(params.labelBn.length).toBeGreaterThan(0);
  });
});

describe("processPendingJobs", () => {
  it("renders an xlsx job to bytes", async () => {
    const { jobId } = await enqueue(NO_PARAM_REPORTS[0], "xlsx");

    const summary = await processPendingJobs();
    expect(summary.done).toBe(1);
    expect(summary.failed).toBe(0);

    const job = await prisma.jobQueue.findUnique({ where: { id: jobId } });
    expect(job?.status).toBe("done");
    expect(job?.error).toBeNull();
    expect(job?.attempts).toBe(1);
    expect(job?.finishedAt).not.toBeNull();
    expect(job?.resultExpiresAt!.getTime()).toBeGreaterThan(Date.now());

    // An xlsx file is a zip: it must start with the PK magic.
    const bytes = Buffer.from(job!.resultBytes!);
    expect(bytes.length).toBeGreaterThan(100);
    expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(job?.resultFileName).toMatch(/\.xlsx$/);
  });

  it("renders a pdf job to bytes", async () => {
    const { jobId } = await enqueue(NO_PARAM_REPORTS[1], "pdf");

    const summary = await processPendingJobs();
    expect(summary.done).toBe(1);

    const job = await prisma.jobQueue.findUnique({ where: { id: jobId } });
    const bytes = Buffer.from(job!.resultBytes!);
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(job?.resultFileName).toMatch(/\.pdf$/);
  });

  it("marks an unprocessable job failed instead of throwing", async () => {
    // Bypass enqueueReport's validation to simulate a job whose report was
    // removed after it was queued.
    await prisma.jobQueue.create({
      data: {
        kind: "report",
        params: { reportKey: "vanished_report", format: "xlsx", params: {} },
        requestedById: FIX.userId,
      },
    });

    const summary = await processPendingJobs();
    expect(summary.failed).toBe(1);
    expect(summary.done).toBe(0);

    const job = await prisma.jobQueue.findFirstOrThrow({ where: { status: "failed" } });
    expect(job.error).toContain("unknown report");
    expect(job.attempts).toBe(1);
    expect(job.resultBytes).toBeNull();
  });

  it("leaves already-running jobs alone and honours the limit", async () => {
    for (const key of NO_PARAM_REPORTS) await enqueue(key);

    const first = await processPendingJobs(1);
    expect(first.done).toBe(1);

    // Only one of the two is done; the other is still pending.
    const statuses = await prisma.jobQueue.findMany({ select: { status: true } });
    expect(statuses.filter((s) => s.status === "done")).toHaveLength(1);
    expect(statuses.filter((s) => s.status === "pending")).toHaveLength(1);

    const second = await processPendingJobs(1);
    expect(second.done).toBe(1);
    expect((await processPendingJobs(1)).done).toBe(0); // nothing left
  });

  it("does not pick up jobs scheduled for the future", async () => {
    await prisma.jobQueue.create({
      data: {
        kind: "report",
        params: { reportKey: "stock_balances", format: "xlsx", params: {} },
        runAfter: new Date(Date.now() + 60_000),
        requestedById: FIX.userId,
      },
    });

    expect(await processPendingJobs()).toEqual({ done: 0, failed: 0 });
    const job = await prisma.jobQueue.findFirstOrThrow({});
    expect(job.status).toBe("pending");
  });
});

describe("getDownloadableJob", () => {
  it("refuses an unknown job", async () => {
    await expect(getDownloadableJob("nope")).rejects.toMatchObject({ code: "missing" });
  });

  it("refuses a job that has not finished", async () => {
    const { jobId } = await enqueue("stock_balances");
    await expect(getDownloadableJob(jobId)).rejects.toMatchObject({ code: "missing" });
  });

  it("returns bytes, a filename and the right mime type", async () => {
    const { jobId } = await enqueue("stock_balances", "xlsx");
    await processPendingJobs();

    const file = await getDownloadableJob(jobId);
    expect(file.bytes.length).toBeGreaterThan(100);
    expect(file.fileName).toMatch(/\.xlsx$/);
    expect(file.mime).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );

    const pdfJob = await enqueue("audit_trail", "pdf");
    await processPendingJobs();
    const pdf = await getDownloadableJob(pdfJob.jobId);
    expect(pdf.mime).toBe("application/pdf");
  });

  it("refuses a payload that has passed its expiry", async () => {
    const job = await prisma.jobQueue.create({
      data: {
        kind: "report",
        params: { reportKey: "stock_balances", format: "xlsx", params: {} },
        status: "done",
        resultBytes: Uint8Array.from([1, 2, 3]),
        resultFileName: "old.xlsx",
        resultExpiresAt: new Date(Date.now() - 1000),
        requestedById: FIX.userId,
      },
    });

    await expect(getDownloadableJob(job.id)).rejects.toMatchObject({ code: "expired" });
  });
});

describe("cleanupExpiredJobs", () => {
  it("deletes only the expired payloads", async () => {
    const keep = await enqueue("stock_balances");
    await processPendingJobs(); // gives it a future expiry

    await prisma.jobQueue.create({
      data: {
        kind: "report",
        params: { reportKey: "stock_balances", format: "xlsx", params: {} },
        status: "done",
        resultBytes: Uint8Array.from([1]),
        resultExpiresAt: new Date(Date.now() - 1000),
        requestedById: FIX.userId,
      },
    });
    // A pending job has no expiry yet and must survive.
    const pending = await enqueue("audit_trail");

    const removed = await cleanupExpiredJobs();
    expect(removed).toBe(1);

    const ids = (await prisma.jobQueue.findMany({ select: { id: true } })).map((j) => j.id);
    expect(ids).toContain(keep.jobId);
    expect(ids).toContain(pending.jobId);
    expect(ids).toHaveLength(2);
  });

  it("returns zero when nothing has expired", async () => {
    await enqueue("stock_balances");
    await processPendingJobs();
    expect(await cleanupExpiredJobs()).toBe(0);
  });
});

describe("listReportJobs", () => {
  it("returns newest first with the requester joined", async () => {
    await enqueue("stock_balances");
    await enqueue("audit_trail", "pdf");

    const jobs = await listReportJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs[0].createdAt.getTime()).toBeGreaterThanOrEqual(jobs[1].createdAt.getTime());
    expect(jobs[0].requestedBy?.name).toBe("Service Fixture");

    expect(await listReportJobs(1)).toHaveLength(1);
  });
});
