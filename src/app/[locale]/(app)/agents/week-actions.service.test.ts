import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, resetRecords, seedFixtures, setBalance } from "@test/service-fixtures";

import {
  addMovementAction,
  addPaymentAction,
  closeRecordAction,
  createAgentAction,
  openWeekAction,
  reopenRecordAction,
  saveEntriesAction,
  saveFinalAction,
  updateAgentAction,
} from "./actions";

/**
 * Action tests for the agent week + catalog actions (the register module's
 * actions, rehomed): session, permission, parse, service, redirect - the
 * redirect target is what the user sees. Book actions are gone with the books.
 *
 * FIX.recordId2 is the only record these tests may CLOSE (weekly_closing is
 * append-only, so a closed fixture record could never be torn down again).
 */

const PREFIX = "SVC-ACT-";
const W3 = "2026-12-14"; // a week with no fixture record

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  // Clears both fixture records' children (entries/movements/payments) and
  // deletes any record a previous test created.
  await resetRecords();
  // Movements deduct real warehouse stock: start every test empty-handed.
  await resetBalances();
  const agents = await prisma.agent.findMany({
    where: { code: { startsWith: PREFIX } },
    select: { id: true },
  });
  const agentIds = agents.map((a) => a.id);
  if (agentIds.length > 0) {
    await prisma.agentMaterial.deleteMany({ where: { agentId: { in: agentIds } } });
    await prisma.agent.deleteMany({ where: { id: { in: agentIds } } });
  }
});

// Where every entry form says it wants to land: the agent page. Both fixture
// records belong to FIX.agentId, so one path serves both.
const recPath = `/agents/${FIX.agentId}`;
const rec2Path = recPath;

describe("session and permission gates", () => {
  it("every action sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createAgentAction(form({ code: "x", name: "x", payPerBiri: "1" }))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
    await expect(
      updateAgentAction(form({ id: "x", name: "x", payPerBiri: "1" })),
    ).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("every action refuses a user without the permission", async () => {
    actAs("no-such-user");
    // Thunks, not promises: creating them all at once would start the actions
    // concurrently and reject before the assertion attached a handler.
    const attempts: Array<[string, () => Promise<void>]> = [
      ["agent", () => createAgentAction(form({ code: "x", name: "x", payPerBiri: "1" }))],
      ["agent edit", () => updateAgentAction(form({ id: "x", name: "x", payPerBiri: "1" }))],
      [
        "open week",
        () => openWeekAction(form({ agentId: FIX.agentId, weekStart: W3 })),
      ],
      ["entries", () => saveEntriesAction(form({ recordId: FIX.recordId, returnTo: recPath }))],
      ["final", () => saveFinalAction(form({ recordId: FIX.recordId, returnTo: recPath }))],
      ["close", () => closeRecordAction(form({ recordId: FIX.recordId2, returnTo: rec2Path }))],
    ];
    for (const [label, run] of attempts) {
      await expect(run(), label).rejects.toMatchObject({ name: "PermissionDenied" });
    }
  });
});


describe("createAgentAction", () => {
  it("rejects a negative pay rate with err=bad_qty", async () => {
    await createAgentAction(
      form({ code: `${PREFIX}AG`, name: "Act Agent", payPerBiri: "-1" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/agents?err=bad_qty");
  });

  it("rejects a duplicate code with err=agent_dup", async () => {
    await createAgentAction(
      form({ code: FIX.agentCode, name: "Dupe", payPerBiri: "0.2" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/agents?err=agent_dup");
  });

  it("creates an agent, parsing a BENGALI pay rate", async () => {
    await createAgentAction(
      form({ code: `${PREFIX}AG2`, name: "Act Agent 2", payPerBiri: "০.২৫" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/agents?msg=agent_created");
    const agent = await prisma.agent.findFirstOrThrow({ where: { code: `${PREFIX}AG2` } });
    expect(Number(agent.payPerBiri)).toBe(0.25);
  });
});

describe("updateAgentAction", () => {
  // Created through the same action the dialog uses, so the test never
  // touches a fixture agent another test may be reading.
  async function newAgent(code: string) {
    await createAgentAction(form({ code, name: "Original", payPerBiri: "0.21" })).catch(
      () => undefined,
    );
    return prisma.agent.findFirstOrThrow({ where: { code } });
  }

  it("saves the scalars, parsing a BENGALI pay rate, and lands back on the statement", async () => {
    const agent = await newAgent(`${PREFIX}UPD`);

    await updateAgentAction(
      form({
        id: agent.id,
        name: "Renamed",
        phone: "01711000000",
        address: "রাজশাহী",
        payPerBiri: "০.৩০",
        returnTo: `/agents/${agent.id}`,
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`/agents/${agent.id}?msg=agent_updated`);
    const after = await prisma.agent.findFirstOrThrow({ where: { id: agent.id } });
    expect(after.name).toBe("Renamed");
    expect(after.phone).toBe("01711000000");
    expect(Number(after.payPerBiri)).toBe(0.3);
    // The code is locked in the edit form and never posted.
    expect(after.code).toBe(`${PREFIX}UPD`);
  });

  it("lands on the list when the list dialog posted it", async () => {
    const agent = await newAgent(`${PREFIX}UPD2`);

    await updateAgentAction(
      form({ id: agent.id, name: "Renamed", payPerBiri: "0.3" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/agents?msg=agent_updated");
  });

  it("rejects an unknown agent with err=agent_missing", async () => {
    await updateAgentAction(
      form({ id: "ghost", name: "x", payPerBiri: "1" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/agents?err=agent_missing");
  });

  it("rejects a negative pay rate with err=bad_qty", async () => {
    const agent = await newAgent(`${PREFIX}UPD3`);

    await updateAgentAction(
      form({ id: agent.id, name: "x", payPerBiri: "-1" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/agents?err=bad_qty");
  });
});


describe("saveEntriesAction", () => {
  function entries(dates: string[], nets: string[], scraps: string[]): FormData {
    const fd = form({ recordId: FIX.recordId, returnTo: recPath });
    dates.forEach((d, i) => {
      fd.append("date", d);
      fd.append("net", nets[i]);
      fd.append("scrap", scraps[i]);
    });
    return fd;
  }

  it("saves rows, parsing BENGALI digits", async () => {
    await saveEntriesAction(entries(["2026-12-01", "2026-12-02"], ["১০০০", "৫০০"], ["১০০", "৫০"])).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    const rows = await prisma.registerDailyEntry.findMany({
      where: { weeklyRecordId: FIX.recordId },
      orderBy: { entryDate: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(Number(rows[0].netQty)).toBe(1000);
    expect(Number(rows[1].netQty)).toBe(500);
    expect(Number(rows[0].totalQty)).toBe(1100);
  });

  it("rejects a date outside the week with err=bad_date", async () => {
    await saveEntriesAction(entries(["2026-12-25"], ["10"], ["1"])).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?err=bad_date`);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
  });

  it("treats an all-zero row as a clear rather than an error", async () => {
    await saveEntriesAction(entries(["2026-12-01"], ["১০০০"], ["১০০"])).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(1);

    await saveEntriesAction(entries(["2026-12-01"], ["0"], ["0"])).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
  });

  it("rejects an empty row list with err=bad_qty", async () => {
    await saveEntriesAction(form({ recordId: FIX.recordId, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });
});

describe("addMovementAction / addPaymentAction", () => {
  it("gives material, parsing a BENGALI qty and deducting the warehouse", async () => {
    await setBalance(5000);
    await addMovementAction(
      form({
        recordId: FIX.recordId,
        returnTo: recPath,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: "২,০০০",
        note: "carry",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=movement`);
    const rows = await prisma.recordMovement.findMany({
      where: { weeklyRecordId: FIX.recordId },
    });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].quantity)).toBe(2000);
    expect(rows[0].kind).toBe("given");

    const bal = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
      },
    });
    expect(Number(bal.quantity)).toBe(3000);
  });

  it("maps a zero qty to err=bad_qty", async () => {
    await addMovementAction(
      form({
        recordId: FIX.recordId,
        returnTo: recPath,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: "0",
      }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });

  it("maps an empty warehouse to err=insufficient and moves nothing", async () => {
    await addMovementAction(
      form({
        recordId: FIX.recordId,
        returnTo: recPath,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: "500",
      }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?err=insufficient`);
    expect(await prisma.recordMovement.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
  });

  it("adds a payment, parsing a BENGALI amount", async () => {
    await addPaymentAction(
      form({
        recordId: FIX.recordId,
        returnTo: recPath,
        kind: "advance",
        amount: "৭৫০",
        paidOn: "2026-12-02",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=payment`);
    const rows = await prisma.recordPayment.findMany({ where: { weeklyRecordId: FIX.recordId } });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(750);
  });

  it("maps a negative amount to err=bad_qty", async () => {
    await addPaymentAction(
      form({ recordId: FIX.recordId, returnTo: recPath, kind: "advance", amount: "-5" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });
});

describe("final -> close -> reopen", () => {
  it("refuses to finalise a record with no entries", async () => {
    await saveFinalAction(form({ recordId: FIX.recordId, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?err=no_entries`);
  });

  it("finalises, then refuses a second time", async () => {
    await saveEntriesAction(
      (() => {
        const fd = form({ recordId: FIX.recordId, returnTo: recPath });
        fd.append("date", "2026-12-01");
        fd.append("net", "১০০০");
        fd.append("scrap", "১০০");
        return fd;
      })(),
    ).catch(() => undefined);

    await saveFinalAction(form({ recordId: FIX.recordId, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?msg=final`);

    await saveFinalAction(form({ recordId: FIX.recordId, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?err=final`);
  });

  it("refuses to close a draft with err=not_final", async () => {
    await closeRecordAction(form({ recordId: FIX.recordId2, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${rec2Path}?err=not_final`);
  });

  it("closes a final record into a snapshot", async () => {
    const fd = form({ recordId: FIX.recordId2, returnTo: recPath });
    fd.append("date", FIX.week2Start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
    await saveFinalAction(form({ recordId: FIX.recordId2, returnTo: recPath })).catch(
      () => undefined,
    );

    await closeRecordAction(form({ recordId: FIX.recordId2, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${rec2Path}?msg=closed`);

    const record = await prisma.weeklyRecord.findFirstOrThrow({
      where: { id: FIX.recordId2 },
    });
    expect(record.status).toBe("closed");
    expect(
      await prisma.weeklyClosing.count({ where: { weeklyRecordId: FIX.recordId2 } }),
    ).toBeGreaterThanOrEqual(1);
  });

  it("reopen is admin-only, then reopens", async () => {
    // Close it first (as admin).
    const fd = form({ recordId: FIX.recordId2, returnTo: recPath });
    fd.append("date", FIX.week2Start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
    await saveFinalAction(form({ recordId: FIX.recordId2, returnTo: recPath })).catch(
      () => undefined,
    );
    await closeRecordAction(form({ recordId: FIX.recordId2, returnTo: recPath })).catch(
      () => undefined,
    );

    // Reopening is an admin correction: the service no longer checks book
    // ownership, so the gate is the action's `data.correct` permission.
    actAs("no-such-user");
    await expect(
      reopenRecordAction(form({ recordId: FIX.recordId2, returnTo: recPath })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });

    actAs(FIX.userId);
    await reopenRecordAction(form({ recordId: FIX.recordId2, returnTo: recPath })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${rec2Path}?msg=reopened`);
    const record = await prisma.weeklyRecord.findFirstOrThrow({ where: { id: FIX.recordId2 } });
    expect(record.status).toBe("open");
    expect(record.isFinal).toBe(false);
  });
});
