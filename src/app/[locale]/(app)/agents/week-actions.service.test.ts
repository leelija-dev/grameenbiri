import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, resetRecords, seedFixtures, setBalance } from "@test/service-fixtures";

import {
  addMovementAction,
  addPaymentAction,
  createAgentAction,
  deleteEntryAction,
  deletePaymentAction,
  saveEntriesAction,
  updateAgentAction,
  updatePaymentAction,
} from "./actions";

/**
 * Action tests for the agent entry actions + catalog (the register module's
 * actions, rehomed): session, permission, parse, service, redirect - the
 * redirect target is what the user sees.
 *
 * The entry actions are ONE-DAY-AT-A-TIME now (client request 2026-12-21):
 * a form posts agent + DATE (never a record id), the date resolves its own
 * week (created on first use), and `entryId`/`paymentId` mark an edit of a
 * history row. Book actions are gone with the books, and so are
 * final-save/close/reopen (weeks never freeze, 2026-12-19).
 */

const PREFIX = "SVC-ACT-";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  // Clears both fixture records' children (entries/movements/payments) and
  // deletes any record a previous test created.
  await resetRecords();
  // Movements deduct real warehouse stock: start every test empty-handed.
  await resetBalances();
  const agents = await prisma.agent.findMany({
    // Name too: a minted `AG-###` handle carries no PREFIX, so the NAME is
    // what makes an action-created agent findable by this sweep.
    where: { OR: [{ code: { startsWith: PREFIX } }, { name: { startsWith: PREFIX } }] },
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
        "entries",
        () => saveEntriesAction(form({ agentId: FIX.agentId, returnTo: recPath })),
      ],
      [
        "entry delete",
        () =>
          deleteEntryAction(
            form({ agentId: FIX.agentId, entryId: "x", returnTo: recPath }),
          ),
      ],
      [
        "payment update",
        () =>
          updatePaymentAction(
            form({ agentId: FIX.agentId, paymentId: "x", returnTo: recPath }),
          ),
      ],
      [
        "payment delete",
        () =>
          deletePaymentAction(
            form({ agentId: FIX.agentId, paymentId: "x", returnTo: recPath }),
          ),
      ],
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

  it("mints the handle: the create form no longer collects a code", async () => {
    // Any posted code is ignored (client request: sequential AG-### handles),
    // so the duplicate path is unreachable from the form - it lives at the
    // service level, pinned in agents.service.test.ts.
    await createAgentAction(
      form({ code: `${PREFIX}IGNORED`, name: `${PREFIX}AG`, payPerBiri: "0.2" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/agents?msg=agent_created");
    const agent = await prisma.agent.findFirstOrThrow({ where: { name: `${PREFIX}AG` } });
    expect(agent.code).toMatch(/^AG-\d{3,}$/);
    expect(agent.code).not.toBe(`${PREFIX}IGNORED`);
  });

  it("creates an agent, parsing a BENGALI pay rate", async () => {
    await createAgentAction(
      form({ name: `${PREFIX}AG2`, payPerBiri: "০.২৫" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/agents?msg=agent_created");
    const agent = await prisma.agent.findFirstOrThrow({ where: { name: `${PREFIX}AG2` } });
    expect(Number(agent.payPerBiri)).toBe(0.25);
    expect(agent.code).toMatch(/^AG-\d{3,}$/); // minted, not posted
  });
});

describe("updateAgentAction", () => {
  /**
   * Created through the same action the dialog uses, so the test never
   * touches a fixture agent another test may be reading. The handle is
   * MINTED now (the form posts no code), so the row is found by name.
   */
  async function newAgent(name: string) {
    await createAgentAction(form({ name, payPerBiri: "0.21" })).catch(() => undefined);
    return prisma.agent.findFirstOrThrow({ where: { name } });
  }

  it("saves the scalars, parsing a BENGALI pay rate, and lands back on the statement", async () => {
    const agent = await newAgent(`${PREFIX}UPD`);

    await updateAgentAction(
      form({
        id: agent.id,
        name: `${PREFIX}RENAMED`,
        phone: "01711000000",
        address: "রাজশাহী",
        payPerBiri: "০.৩০",
        returnTo: `/agents/${agent.id}`,
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`/agents/${agent.id}?msg=agent_updated`);
    const after = await prisma.agent.findFirstOrThrow({ where: { id: agent.id } });
    expect(after.name).toBe(`${PREFIX}RENAMED`);
    expect(after.phone).toBe("01711000000");
    expect(Number(after.payPerBiri)).toBe(0.3);
    // The minted handle is what other records quote: an edit never changes it.
    expect(after.code).toBe(agent.code);
    expect(after.code).toMatch(/^AG-\d{3,}$/);
  });

  it("lands on the list when the list dialog posted it", async () => {
    const agent = await newAgent(`${PREFIX}UPD2`);

    await updateAgentAction(
      form({ id: agent.id, name: `${PREFIX}RENAMED`, payPerBiri: "0.3" }),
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


describe("saveEntriesAction (one day per save)", () => {
  /** The single-day form: agent + date + the row's two numbers. */
  function entry(
    dateIso: string,
    net: string,
    scrap: string,
    extra: Record<string, string> = {},
  ): FormData {
    return form({ agentId: FIX.agentId, returnTo: recPath, date: dateIso, net, scrap, ...extra });
  }

  it("saves ONE day, parsing BENGALI digits", async () => {
    await saveEntriesAction(entry("2026-12-01", "১০০০", "১০০")).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    const rows = await prisma.registerDailyEntry.findMany({
      where: { weeklyRecordId: FIX.recordId },
    });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].netQty)).toBe(1000);
    expect(Number(rows[0].totalQty)).toBe(1100);
    expect(rows[0].entryDate.toISOString().slice(0, 10)).toBe("2026-12-01");
  });

  it("opens the week the date falls in when nobody has yet", async () => {
    // No "open week" step any more: 2026-12-25 belongs to a week with no
    // record, and the save creates it (Sl. No. included) on the way.
    await saveEntriesAction(entry("2026-12-25", "10", "1")).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    const record = await prisma.weeklyRecord.findFirstOrThrow({
      where: { agentId: FIX.agentId, weekStart: new Date("2026-12-21") },
    });
    expect(record.recordCode).toBe("01"); // first record of that week
    const row = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: record.id },
    });
    expect(row.entryDate.toISOString().slice(0, 10)).toBe("2026-12-25");
  });

  it("rejects an unparseable date and creates nothing", async () => {
    await saveEntriesAction(entry("nonsense", "10", "1")).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=bad_date`);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
    expect(await prisma.weeklyRecord.count()).toBe(2); // the fixture pair only
  });

  it("treats an all-zero row as a clear rather than an error", async () => {
    await saveEntriesAction(entry("2026-12-01", "১০০০", "১০০")).catch(() => undefined);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(1);

    await saveEntriesAction(entry("2026-12-01", "0", "0")).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
  });

  it("rejects a blank form with err=bad_qty and opens no week", async () => {
    await saveEntriesAction(form({ agentId: FIX.agentId, returnTo: recPath })).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
    expect(await prisma.weeklyRecord.count()).toBe(2);
  });

  it("edits the row it was pointed at", async () => {
    await saveEntriesAction(entry("2026-12-01", "১০০০", "১০০")).catch(() => undefined);
    const row = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId },
    });

    await saveEntriesAction(entry("2026-12-01", "42", "8", { entryId: row.id })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(1);
    const after = await prisma.registerDailyEntry.findUniqueOrThrow({ where: { id: row.id } });
    expect(Number(after.netQty)).toBe(42);
    expect(Number(after.totalQty)).toBe(50);
  });

  it("moves the row when the corrected date lands in another week", async () => {
    await saveEntriesAction(entry("2026-12-01", "১০০০", "১০০")).catch(() => undefined);
    const row = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId },
    });

    await saveEntriesAction(entry("2026-12-10", "1000", "100", { entryId: row.id })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe(`${recPath}?msg=entries`);
    const after = await prisma.registerDailyEntry.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.entryDate.toISOString().slice(0, 10)).toBe("2026-12-10");
    // 12-10 belongs to the fixture's SECOND week: the row followed its day.
    expect(after.weeklyRecordId).toBe(FIX.recordId2);
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
  });

  it("refuses to move onto a day that already has an entry", async () => {
    await saveEntriesAction(entry("2026-12-01", "১০০০", "১০০")).catch(() => undefined);
    await saveEntriesAction(entry("2026-12-02", "500", "50")).catch(() => undefined);
    const first = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId, entryDate: new Date("2026-12-01") },
    });

    await saveEntriesAction(entry("2026-12-02", "1000", "100", { entryId: first.id })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe(`${recPath}?err=entry_exists`);
    // NEITHER row moved: the destination stayed exactly as it was.
    expect(await prisma.registerDailyEntry.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(2);
  });

  it("refuses a row that belongs to another agent", async () => {
    // AGENT 2's own day, saved through AGENT 2's form...
    await saveEntriesAction(
      form({
        agentId: FIX.agentId2,
        returnTo: `/agents/${FIX.agentId2}`,
        date: "2026-12-01",
        net: "5",
        scrap: "0",
      }),
    ).catch(() => undefined);
    const foreign = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecord: { agentId: FIX.agentId2 } },
    });

    // ...must never be hijacked by AGENT 1's form.
    await saveEntriesAction(entry("2026-12-01", "999", "0", { entryId: foreign.id })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe(`${recPath}?err=not_found`);
    const after = await prisma.registerDailyEntry.findUniqueOrThrow({ where: { id: foreign.id } });
    expect(Number(after.netQty)).toBe(5); // untouched
  });
});

describe("deleteEntryAction", () => {
  it("deletes a saved day and lands back on the same view", async () => {
    await saveEntriesAction(
      form({ agentId: FIX.agentId, returnTo: recPath, date: "2026-12-01", net: "10", scrap: "1" }),
    ).catch(() => undefined);
    const row = await prisma.registerDailyEntry.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId },
    });

    await deleteEntryAction(
      form({ agentId: FIX.agentId, entryId: row.id, returnTo: recPath }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=entry_deleted`);
    expect(await prisma.registerDailyEntry.findUnique({ where: { id: row.id } })).toBeNull();
  });

  it("maps a missing row to err=not_found", async () => {
    await deleteEntryAction(
      form({ agentId: FIX.agentId, entryId: "ghost-entry", returnTo: recPath }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=not_found`);
  });
});

describe("addMovementAction / addPaymentAction", () => {
  /** The forms post agent + DATE: the date picks the day AND its week. */
  function on(date: string, extra: Record<string, string>): FormData {
    return form({ agentId: FIX.agentId, returnTo: recPath, occurredAt: date, ...extra });
  }

  it("gives material, parsing a BENGALI qty and deducting the warehouse", async () => {
    await setBalance(5000);
    await addMovementAction(
      on("2026-12-01", {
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
    expect(rows[0].occurredAt.toISOString().slice(0, 10)).toBe("2026-12-01");

    const bal = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
      },
    });
    expect(Number(bal.quantity)).toBe(3000);
  });

  it("opens the week the hand-over date falls in", async () => {
    await setBalance(5000);
    await addMovementAction(
      on("2026-12-25", { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, qty: "10" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=movement`);
    const record = await prisma.weeklyRecord.findFirstOrThrow({
      where: { agentId: FIX.agentId, weekStart: new Date("2026-12-21") },
    });
    expect(await prisma.recordMovement.count({ where: { weeklyRecordId: record.id } })).toBe(1);
  });

  it("maps a zero qty to err=bad_qty WITHOUT opening a week", async () => {
    await addMovementAction(
      on("2026-12-25", { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, qty: "0" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
    expect(await prisma.weeklyRecord.count()).toBe(2);
  });

  it("maps an empty warehouse to err=insufficient and moves nothing", async () => {
    await addMovementAction(
      on("2026-12-01", { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, qty: "500" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=insufficient`);
    expect(await prisma.recordMovement.count({ where: { weeklyRecordId: FIX.recordId } })).toBe(0);
  });

  it("adds a payment, parsing a BENGALI amount", async () => {
    await addPaymentAction(
      form({
        agentId: FIX.agentId,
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
    expect(rows[0].paidOn.toISOString().slice(0, 10)).toBe("2026-12-02");
  });

  it("maps a negative amount to err=bad_qty and opens no week", async () => {
    await addPaymentAction(
      form({ agentId: FIX.agentId, returnTo: recPath, kind: "advance", amount: "-5" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
    expect(await prisma.weeklyRecord.count()).toBe(2);
  });

  it("maps an unknown kind to err=bad_qty", async () => {
    await addPaymentAction(
      form({ agentId: FIX.agentId, returnTo: recPath, kind: "bribe", amount: "10" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });
});

describe("updatePaymentAction / deletePaymentAction", () => {
  /** A payment in fixture week 1, created through the same action. */
  async function payment(): Promise<string> {
    await addPaymentAction(
      form({
        agentId: FIX.agentId,
        returnTo: recPath,
        kind: "advance",
        amount: "500",
        paidOn: "2026-12-02",
      }),
    ).catch(() => undefined);
    const row = await prisma.recordPayment.findFirstOrThrow({
      where: { weeklyRecordId: FIX.recordId },
    });
    return row.id;
  }

  it("edits amount, kind and note and lands back on the same view", async () => {
    const paymentId = await payment();

    await updatePaymentAction(
      form({
        agentId: FIX.agentId,
        returnTo: recPath,
        paymentId,
        kind: "payment",
        amount: "250",
        paidOn: "2026-12-02",
        note: "half",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=payment_updated`);
    const after = await prisma.recordPayment.findUniqueOrThrow({ where: { id: paymentId } });
    expect(Number(after.amount)).toBe(250);
    expect(after.kind).toBe("payment");
    expect(after.note).toBe("half");
    expect(after.weeklyRecordId).toBe(FIX.recordId); // same day, same week
  });

  it("moves the row into the week its corrected date falls in", async () => {
    const paymentId = await payment();

    await updatePaymentAction(
      form({
        agentId: FIX.agentId,
        returnTo: recPath,
        paymentId,
        kind: "advance",
        amount: "500",
        paidOn: "2026-12-10",
        note: "first",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=payment_updated`);
    const after = await prisma.recordPayment.findUniqueOrThrow({ where: { id: paymentId } });
    expect(after.paidOn.toISOString().slice(0, 10)).toBe("2026-12-10");
    expect(after.weeklyRecordId).toBe(FIX.recordId2); // 12-10 lives in week 2
  });

  it("maps a missing payment to err=not_found", async () => {
    await updatePaymentAction(
      form({
        agentId: FIX.agentId,
        returnTo: recPath,
        paymentId: "ghost-payment",
        kind: "advance",
        amount: "10",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=not_found`);
  });

  it("deletes a payment", async () => {
    const paymentId = await payment();

    await deletePaymentAction(
      form({ agentId: FIX.agentId, returnTo: recPath, paymentId }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?msg=payment_deleted`);
    expect(await prisma.recordPayment.findUnique({ where: { id: paymentId } })).toBeNull();
  });

  it("maps a missing payment to err=not_found on delete too", async () => {
    await deletePaymentAction(
      form({ agentId: FIX.agentId, returnTo: recPath, paymentId: "ghost-payment" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe(`${recPath}?err=not_found`);
  });
});
