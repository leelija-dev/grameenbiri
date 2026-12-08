import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { GET } from "./route";

/**
 * Cron endpoint (PLAN §3 / §9): the shared secret is the only gate, compared
 * with timingSafeEqual - and a missing or wrong-length token must be rejected
 * BEFORE the comparison so the response time cannot leak the secret's length.
 */

const SECRET = "test-cron-secret-0123456789";
const previousSecret = process.env.CRON_SECRET;

const call = (query: string) => GET(new Request(`http://localhost/api/cron/reports${query}`));

beforeAll(async () => {
  process.env.CRON_SECRET = SECRET;
  await seedFixtures();
});

beforeEach(async () => {
  await prisma.jobQueue.deleteMany({});
});

afterAll(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
  return prisma.jobQueue.deleteMany({});
});

describe("token gate", () => {
  it("rejects a missing token with 401", async () => {
    const res = await call("");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects a wrong token of the SAME length (exercises timingSafeEqual)", async () => {
    const wrong = `${SECRET.slice(0, -1)}X`;
    expect(wrong).toHaveLength(SECRET.length);
    expect((await call(`?token=${wrong}`)).status).toBe(401);
  });

  it("rejects a token of a different length before comparing", async () => {
    expect((await call("?token=short")).status).toBe(401);
  });

  it("rejects everything when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    try {
      // Even the "right" token is meaningless without a configured secret.
      expect((await call(`?token=${SECRET}`)).status).toBe(401);
    } finally {
      process.env.CRON_SECRET = SECRET;
    }
  });
});

describe("drain", () => {
  it("accepts the right token and reports what it did", async () => {
    const res = await call(`?token=${SECRET}`);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      ok: boolean;
      // Named `processed` but holds the drain SUMMARY from processPendingJobs,
      // not a count - asserted here so a future rename is deliberate.
      processed: { done: number; failed: number };
      expiredRemoved: number;
      ts: number;
    };
    expect(body.ok).toBe(true);
    expect(body.processed).toEqual({ done: 0, failed: 0 }); // queue is empty
    expect(body.expiredRemoved).toBe(0);
    expect(body.ts).toBeGreaterThan(0);
  });

  it("processes a pending report job", async () => {
    await prisma.jobQueue.create({
      data: {
        kind: "report",
        params: { reportKey: "stock_balances", format: "xlsx", params: {} },
        requestedById: FIX.userId,
      },
    });

    const body = (await (await call(`?token=${SECRET}`)).json()) as {
      processed: { done: number };
    };
    expect(body.processed.done).toBe(1);

    const job = await prisma.jobQueue.findFirstOrThrow({});
    expect(job.status).toBe("done");
    expect(job.resultBytes).not.toBeNull();
  });

  it("purges expired payloads in the same pass", async () => {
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

    const body = (await (await call(`?token=${SECRET}`)).json()) as { expiredRemoved: number };
    expect(body.expiredRemoved).toBe(1);
    expect(await prisma.jobQueue.count()).toBe(0);
  });
});
