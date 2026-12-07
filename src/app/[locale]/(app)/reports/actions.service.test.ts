import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { processPendingJobs } from "@/server/jobs";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { seedFixtures } from "@test/service-fixtures";

import { requestReportAction } from "./actions";

/**
 * Report request action (PLAN M9): validate -> enqueue -> inline drain ->
 * redirect. The redirect tells the UI which toast to show.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.jobQueue.deleteMany({});
});

const base = { reportKey: "stock_balances", format: "xlsx" };

describe("requestReportAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(requestReportAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without report.export", async () => {
    actAs("no-such-user");
    await expect(requestReportAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("rejects an unknown report key with err=unknown", async () => {
    await requestReportAction(form({ ...base, reportKey: "nope" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/reports?err=unknown");
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("rejects a report whose required params are missing", async () => {
    // weekly_register needs a recordId; without it there is nothing to report on.
    await requestReportAction(form({ ...base, reportKey: "weekly_register" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/reports?err=unknown");
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("queues an xlsx report, drains it inline, and audits it", async () => {
    await requestReportAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe("/reports?msg=queued");
    const job = await prisma.jobQueue.findFirstOrThrow({});
    // The action enqueues AND drains inline - the cron is only a safety net
    // for whatever the inline attempt missed (Hostinger's 120s cap).
    expect(job.status).toBe("done");
    expect(job.resultBytes).not.toBeNull();
    const params = job.params as { reportKey: string; format: string };
    expect(params.reportKey).toBe("stock_balances");
    expect(params.format).toBe("xlsx");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "report_requested", entityId: job.id },
    });
    expect(audit?.after).toMatchObject({ reportKey: "stock_balances", format: "xlsx" });
  });

  it("treats any unrecognised format as xlsx", async () => {
    await requestReportAction(form({ ...base, format: "csv" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/reports?msg=queued");
    const job = await prisma.jobQueue.findFirstOrThrow({});
    const params = job.params as { format: string };
    expect(params.format).toBe("xlsx");
  });

  it("queues a pdf report", async () => {
    await requestReportAction(form({ ...base, format: "pdf" })).catch(() => undefined);
    const job = await prisma.jobQueue.findFirstOrThrow({});
    const params = job.params as { format: string };
    expect(params.format).toBe("pdf");
  });

  it("leaves nothing for the cron to re-drain", async () => {
    await requestReportAction(form(base)).catch(() => undefined);

    // The inline drain already finished it; a second drain must be a no-op
    // rather than re-rendering the same file.
    const summary = await processPendingJobs();
    expect(summary).toEqual({ done: 0, failed: 0 });

    const job = await prisma.jobQueue.findFirstOrThrow({});
    expect(job.status).toBe("done");
    expect(job.attempts).toBe(1);
  });
});
