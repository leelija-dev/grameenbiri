import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, resetRecords, seedFixtures } from "@test/service-fixtures";

import { createDispatchAction, recordReturnAction, settleAction } from "./actions";

/**
 * Action tests for agent dispatch, material return and settlement (PLAN M6).
 *
 * The redirect carries a localized message code (`msg=...` / `err=...`) plus
 * the agent page, which is how the UI decides what to toast.
 */

const W4 = { start: "2026-12-21", end: "2026-12-27" };
const agentPath = `/agents/${FIX.agentId}`;

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  await resetRecords();
  // Settlements are not append-only; without this the "settled once" count
  // would grow on every run.
  await prisma.agentSettlement.deleteMany({});
  await prisma.agentDispatchItem.deleteMany({});
  await prisma.agentDispatch.deleteMany({});
});

async function setBalance(qty: number): Promise<void> {
  await prisma.stockBalance.update({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
    data: { quantity: qty },
  });
}

async function balance(): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

const dispatchForm = (overrides: Record<string, string> = {}, qty = "৪০০") =>
  form({
    agentId: FIX.agentId,
    warehouseId: FIX.warehouseId,
    stockItemId: FIX.itemId,
    note: "to agent",
    ...overrides,
    qty,
  });

describe("createDispatchAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createDispatchAction(dispatchForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without agent.dispatch_write", async () => {
    actAs("no-such-user");
    await expect(createDispatchAction(dispatchForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.agentDispatch.count()).toBe(0);
  });

  it("dispatches stock, parsing a BENGALI qty", async () => {
    await setBalance(1000);
    await createDispatchAction(dispatchForm({}, "৪০০")).catch(() => undefined);

    expect(lastRedirect()).toBe(`${agentPath}?msg=dispatch`);
    expect(await balance()).toBe(600);

    const dispatch = await prisma.agentDispatch.findFirstOrThrow({
      include: { items: true },
    });
    expect(dispatch.agentId).toBe(FIX.agentId);
    expect(Number(dispatch.items[0].qtySent)).toBe(400);
  });

  it("maps a zero qty to errDispatchQty", async () => {
    await setBalance(1000);
    await createDispatchAction(dispatchForm({}, "0")).catch(() => undefined);

    expect(lastRedirect()).toBe(`${agentPath}?err=errDispatchQty`);
    expect(await balance()).toBe(1000);
    expect(await prisma.agentDispatch.count()).toBe(0);
  });

  it("maps an unknown agent to errDispatchQty", async () => {
    await createDispatchAction(dispatchForm({ agentId: "ghost" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/agents/ghost?err=errDispatchQty");
  });

  it("maps an oversell to errDispatchQty and leaves the balance alone", async () => {
    await setBalance(100);
    await createDispatchAction(dispatchForm({}, "৫০০")).catch(() => undefined);

    expect(lastRedirect()).toBe(`${agentPath}?err=errDispatchQty`);
    expect(await balance()).toBe(100);
    expect(await prisma.agentDispatch.count()).toBe(0);
  });
});

describe("recordReturnAction", () => {
  async function dispatchOne(qty: string): Promise<string> {
    await setBalance(1000);
    await createDispatchAction(dispatchForm({}, qty)).catch(() => undefined);
    const dispatch = await prisma.agentDispatch.findFirstOrThrow({
      orderBy: { dispatchedAt: "desc" },
    });
    return dispatch.id;
  }

  it("records a partial return and restores the balance", async () => {
    const dispatchId = await dispatchOne("১০০০");
    expect(await balance()).toBe(0); // fully dispatched

    await recordReturnAction(
      form({
        dispatchId,
        agentId: FIX.agentId,
        stockItemId: FIX.itemId,
        qty: "৪০০",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${agentPath}?msg=return`);
    expect(await balance()).toBe(400);

    const item = await prisma.agentDispatchItem.findFirstOrThrow({ where: { dispatchId } });
    expect(Number(item.qtyReturned)).toBe(400);
  });

  it("maps an over-return to errAlreadyReturned", async () => {
    const dispatchId = await dispatchOne("১০০");
    await recordReturnAction(
      form({ dispatchId, agentId: FIX.agentId, stockItemId: FIX.itemId, qty: "৫০০" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${agentPath}?err=errAlreadyReturned`);
    expect(await balance()).toBe(900); // 1000 - 100 dispatched, nothing returned
  });

  it("maps an unknown dispatch to errDispatchQty", async () => {
    await recordReturnAction(
      form({ dispatchId: "ghost", agentId: FIX.agentId, stockItemId: FIX.itemId, qty: "10" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`${agentPath}?err=errDispatchQty`);
  });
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
