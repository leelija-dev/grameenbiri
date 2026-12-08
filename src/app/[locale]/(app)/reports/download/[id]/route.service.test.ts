import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { GET } from "./route";

/**
 * Report download route (PLAN M9): report.export is checked SERVER-SIDE, so
 * hiding the button is not the control. Bytes are stored in the database (the
 * hosting filesystem is wiped on redeploy) and expire after 7 days.
 */

beforeAll(seedFixtures);

beforeEach(() => {
  resetActionContext();
  return prisma.jobQueue.deleteMany({});
});

const call = (id: string) =>
  GET(new Request(`http://localhost/en/reports/download/${id}`), {
    params: Promise.resolve({ locale: "en", id }),
  });

async function finishedJob(overrides: Record<string, unknown> = {}): Promise<string> {
  const job = await prisma.jobQueue.create({
    data: {
      kind: "report",
      params: { reportKey: "stock_balances", format: "xlsx", params: {} },
      status: "done",
      resultBytes: Uint8Array.from([0x50, 0x4b, 0x03, 0x04]), // PK zip magic
      resultFileName: "stock_balances.xlsx",
      resultExpiresAt: new Date(Date.now() + 86_400_000),
      requestedById: FIX.userId,
      ...overrides,
    },
  });
  return job.id;
}

describe("authentication and authorization", () => {
  it("returns 401 for a signed-out request", async () => {
    actAs(null);
    const res = await call("anything");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("returns 403 for a user without report.export", async () => {
    actAs("no-such-user");
    const id = await finishedJob();
    const res = await call(id);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
  });

  it("does not leak whether the job exists to an unauthorized caller", async () => {
    actAs("no-such-user");
    expect((await call("no-such-job")).status).toBe(403); // 403, not 404
  });
});

describe("serving the file", () => {
  it("streams the bytes with download headers", async () => {
    const id = await finishedJob();
    const res = await call(id);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(res.headers.get("Content-Disposition")).toContain('filename="stock_balances.xlsx"');
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.subarray(0, 2))).toEqual([0x50, 0x4b]); // "PK"
  });

  it("returns 404 for an unknown job", async () => {
    expect((await call("no-such-job")).status).toBe(404);
  });

  it("returns 410 once the payload has expired", async () => {
    const id = await finishedJob({ resultExpiresAt: new Date(Date.now() - 1000) });
    const res = await call(id);
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: "expired" });
  });

  it("returns 404 for a job that never finished", async () => {
    const job = await prisma.jobQueue.create({
      data: { kind: "report", params: { reportKey: "stock_balances", format: "xlsx", params: {} } },
    });
    expect((await call(job.id)).status).toBe(404);
  });
});
