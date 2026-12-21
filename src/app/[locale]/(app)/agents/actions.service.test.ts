import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, resetRecords, seedFixtures } from "@test/service-fixtures";

import { settleAction } from "./actions";

/**
 * Action tests for agent settlement (PLAN M6). The settle button lives on
 * /agent-report now (client request 2026-12-19), so the redirect carries the
 * report's own filtered view (agentId/from/to) plus the outcome code
 * (`msg=settled` / `err=...`) - that is how the report page toasts.
 *
 * Settlement itself computes LIVE: an open week settles like any other.
 */

const W4 = { start: "2026-12-21", end: "2026-12-27" };

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  await resetRecords();
  // Settlements are not append-only; without this the "settled once" count
  // would grow on every run.
  await prisma.agentSettlement.deleteMany({});
});

describe("settleAction", () => {
  /**
   * Agent 2 has no earlier weeks, so one of their weeks settles cleanly -
   * with entries and NO close anywhere (weeks never freeze).
   */
  async function weekForAgent2(): Promise<void> {
    const { saveEntriesAction } = await import("./actions");
    const { openWeekForAgent } = await import("@/server/registers/records");
    await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: W4.start },
      { userId: FIX.userId },
    ).catch(() => undefined);
    const record = await prisma.weeklyRecord.findFirstOrThrow({
      where: { agentId: FIX.agentId2, weekStart: new Date(W4.start) },
    });

    const fd = form({ recordId: record.id, returnTo: `/agents/${FIX.agentId2}` });
    fd.append("date", W4.start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
  }

  it("refuses a user without agent.settlement_write", async () => {
    actAs("no-such-user");
    await expect(
      settleAction(form({ agentId: FIX.agentId, weekStart: "2026-12-07" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
  });

  it("settles an OPEN week and lands back on the report's filtered view", async () => {
    await weekForAgent2();

    await settleAction(
      form({ agentId: FIX.agentId2, weekStart: W4.start, from: W4.start, to: W4.end }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(
      `/agent-report?agentId=${FIX.agentId2}&from=${W4.start}&to=${W4.end}&msg=settled`,
    );
    expect(await prisma.agentSettlement.count({ where: { agentId: FIX.agentId2 } })).toBe(1);
  });

  it("defaults the report range to the settled week itself", async () => {
    await weekForAgent2();

    await settleAction(form({ agentId: FIX.agentId2, weekStart: W4.start })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe(
      `/agent-report?agentId=${FIX.agentId2}&from=${W4.start}&to=${W4.start}&msg=settled`,
    );
  });

  it("refuses to settle the same week twice with err=errSettleExists", async () => {
    await weekForAgent2();

    await settleAction(form({ agentId: FIX.agentId2, weekStart: W4.start })).catch(
      () => undefined,
    );
    expect(await prisma.agentSettlement.count({ where: { agentId: FIX.agentId2 } })).toBe(1);

    await settleAction(form({ agentId: FIX.agentId2, weekStart: W4.start })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(
      `/agent-report?agentId=${FIX.agentId2}&from=${W4.start}&to=${W4.start}&err=errSettleExists`,
    );
    expect(await prisma.agentSettlement.count({ where: { agentId: FIX.agentId2 } })).toBe(1);
  });

  it("maps an unknown agent to err=errAgentMissing", async () => {
    await settleAction(form({ agentId: "ghost", weekStart: W4.start })).catch(() => undefined);

    expect(lastRedirect()).toBe(
      `/agent-report?agentId=ghost&from=${W4.start}&to=${W4.start}&err=errAgentMissing`,
    );
  });
});
