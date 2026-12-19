import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, resetRecords, seedFixtures } from "@test/service-fixtures";

import { settleAction } from "./actions";

/**
 * Action tests for agent settlement (PLAN M6). The redirect carries a
 * localized message code (`msg=...` / `err=...`) plus the agent page, which
 * is how the UI decides what to toast.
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
   * Close week 2 for agent 1 - used to prove the earlier-open guard: week 2
   * can be closed, but week 1 is still a draft so its carry is not final.
   */
  async function closeWeek2(): Promise<void> {
    const { saveEntriesAction, saveFinalAction, closeRecordAction } = await import("./actions");
    const back = `/agents/${FIX.agentId}`;
    const fd = form({ recordId: FIX.recordId2, returnTo: back });
    fd.append("date", FIX.week2Start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
    await saveFinalAction(form({ recordId: FIX.recordId2, returnTo: back })).catch(
      () => undefined,
    );
    await closeRecordAction(form({ recordId: FIX.recordId2, returnTo: back })).catch(
      () => undefined,
    );
  }

  /**
   * Agent 2 has no earlier weeks at all, so a week of theirs can genuinely be
   * settled - agent 1 never can while week 1 is a draft.
   */
  async function closedWeekForAgent2(open: boolean): Promise<void> {
    const { saveEntriesAction, saveFinalAction, closeRecordAction } = await import("./actions");
    const { openWeekForAgent } = await import("@/server/registers/records");
    await openWeekForAgent(
      { agentId: FIX.agentId2, weekStartIso: W4.start },
      { userId: FIX.userId },
    ).catch(() => undefined);
    const record = await prisma.weeklyRecord.findFirstOrThrow({
      where: { agentId: FIX.agentId2, weekStart: new Date(W4.start) },
    });

    const back = `/agents/${FIX.agentId2}`;
    const fd = form({ recordId: record.id, returnTo: back });
    fd.append("date", W4.start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
    if (open) return;

    await saveFinalAction(form({ recordId: record.id, returnTo: back })).catch(
      () => undefined,
    );
    await closeRecordAction(form({ recordId: record.id, returnTo: back })).catch(
      () => undefined,
    );
  }

  it("refuses a user without agent.settlement_write", async () => {
    actAs("no-such-user");
    await expect(
      settleAction(form({ agentId: FIX.agentId, weekStart: "2026-12-07" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
  });

  it("maps an open record to errNotClosed", async () => {
    await closedWeekForAgent2(true);
    await settleAction(form({ agentId: FIX.agentId2, weekStart: W4.start })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(
      `/agents/${FIX.agentId2}?err=errNotClosed&week=${W4.start}`,
    );
  });

  it("maps an open EARLIER week to errEarlierOpen", async () => {
    // Week 1 is a draft, so week 2's carry chain is not final even though
    // week 2 itself is closed.
    await closeWeek2();
    await settleAction(form({ agentId: FIX.agentId, weekStart: "2026-12-07" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(
      `/agents/${FIX.agentId}?err=errEarlierOpen&week=2026-12-07`,
    );
  });

  it("settles a closed week, then refuses to settle it twice", async () => {
    await closedWeekForAgent2(false);

    await settleAction(form({ agentId: FIX.agentId2, weekStart: W4.start })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`/agents/${FIX.agentId2}?msg=settled&week=${W4.start}`);
    expect(await prisma.agentSettlement.count({ where: { agentId: FIX.agentId2 } })).toBe(1);

    await settleAction(form({ agentId: FIX.agentId2, weekStart: W4.start })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(
      `/agents/${FIX.agentId2}?err=errSettleExists&week=${W4.start}`,
    );
    expect(await prisma.agentSettlement.count({ where: { agentId: FIX.agentId2 } })).toBe(1);
  });
});
