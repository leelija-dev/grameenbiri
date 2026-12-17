import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { processPendingJobs } from "@/server/jobs";
import { actAs, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { POST } from "./route";

/**
 * Agent report download route: validate -> enqueue -> inline drain ->
 * redirect STRAIGHT to the file (the instant-download UX the client asked
 * for). Generation and download are both report.export gated.
 *
 * Plain form POST on purpose - see the route's header comment for the
 * Server Action pushState bug this replaces.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.jobQueue.deleteMany({});
});

const base = { agentId: FIX.agentId, from: "2026-11-30", to: "2026-12-13", format: "xlsx" };

function post(data: Record<string, string>): Promise<never> {
  const fd = new FormData();
  for (const [key, value] of Object.entries(data)) fd.set(key, value);
  return POST(new Request("http://localhost/en/agent-report/download", { method: "POST", body: fd }), {
    params: Promise.resolve({ locale: "en" }),
  });
}

/** The action signals everything through redirect targets (mocked to throw). */
const postQuietly = (data: Record<string, string>) => post(data).catch(() => undefined);

describe("POST /agent-report/download", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(post(base)).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("bounces a user without report.export and queues nothing", async () => {
    actAs("no-such-user");
    await expect(post(base)).rejects.toThrow();
    expect(lastRedirect()).toBe("/agent-report?err=perm");
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("rejects an inverted range with err=date and queues nothing", async () => {
    await postQuietly({ ...base, from: "2026-12-13", to: "2026-11-30" });
    expect(lastRedirect()).toBe("/agent-report?err=date");
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("rejects a malformed date with err=date", async () => {
    await postQuietly({ ...base, from: "soon" });
    expect(lastRedirect()).toBe("/agent-report?err=date");
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("rejects an unknown agent with err=agent and queues nothing", async () => {
    await postQuietly({ ...base, agentId: "ghost" });
    expect(lastRedirect()).toBe(
      "/agent-report?agentId=ghost&from=2026-11-30&to=2026-12-13&err=agent",
    );
    expect(await prisma.jobQueue.count()).toBe(0);
  });

  it("renders the filtered view inline and redirects straight to the file", async () => {
    await postQuietly(base);

    const target = lastRedirect() ?? "";
    expect(target).toMatch(/^\/reports\/download\//);
    const jobId = target.slice(target.lastIndexOf("/") + 1);

    const job = await prisma.jobQueue.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe("done");
    expect(job.resultBytes).not.toBeNull();
    expect(job.resultFileName).toMatch(/\.xlsx$/);

    // The export carries EXACTLY the params the page was showing.
    const params = job.params as {
      reportKey: string;
      format: string;
      params: Record<string, string>;
    };
    expect(params.reportKey).toBe("agent_sheets");
    expect(params.format).toBe("xlsx");
    expect(params.params).toEqual({
      agentId: FIX.agentId,
      from: "2026-11-30",
      to: "2026-12-13",
    });

    const audit = await prisma.auditLog.findFirst({
      where: { action: "report_requested", entityId: jobId },
    });
    expect(audit?.after).toMatchObject({ reportKey: "agent_sheets", format: "xlsx" });
  });

  it("treats any unrecognised format as xlsx", async () => {
    await postQuietly({ ...base, format: "csv" });
    expect(lastRedirect()).toMatch(/^\/reports\/download\//);
    const job = await prisma.jobQueue.findFirstOrThrow({});
    const params = job.params as { format: string };
    expect(params.format).toBe("xlsx");
  });

  it("queues a pdf report", async () => {
    await postQuietly({ ...base, format: "pdf" });
    expect(lastRedirect()).toMatch(/^\/reports\/download\//);
    const job = await prisma.jobQueue.findFirstOrThrow({});
    const params = job.params as { format: string };
    expect(params.format).toBe("pdf");
    expect(job.resultFileName).toMatch(/\.pdf$/);
  });

  it("leaves nothing for the cron to re-drain", async () => {
    await postQuietly(base);

    const summary = await processPendingJobs();
    expect(summary).toEqual({ done: 0, failed: 0 });

    const job = await prisma.jobQueue.findFirstOrThrow({});
    expect(job.status).toBe("done");
    expect(job.attempts).toBe(1);
  });
});
