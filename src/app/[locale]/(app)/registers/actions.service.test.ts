import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetRecords, seedFixtures } from "@test/service-fixtures";

import {
  addMovementAction,
  addPaymentAction,
  assignBookAction,
  closeRecordAction,
  createAgentAction,
  createBookAction,
  createRecordAction,
  reopenRecordAction,
  saveEntriesAction,
  saveFinalAction,
} from "./actions";

/**
 * Action tests for the register module (PLAN M4) - ten actions, the largest
 * action file in the app. Each one is the same shape: session, permission,
 * parse, service, redirect; the redirect target is what the user sees.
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
  await prisma.registerBook.deleteMany({ where: { code: { startsWith: PREFIX } } });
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

const recPath = `/registers/${FIX.bookId}/${FIX.recordId}`;
const rec2Path = `/registers/${FIX.bookId}/${FIX.recordId2}`;

describe("session and permission gates", () => {
  it("every action sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createBookAction(form({ code: "x", name: "x" }))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("every action refuses a user without the permission", async () => {
    actAs("no-such-user");
    // Thunks, not promises: creating them all at once would start six actions
    // concurrently and reject before the assertion attached a handler.
    const attempts: Array<[string, () => Promise<void>]> = [
      ["book", () => createBookAction(form({ code: "x", name: "x" }))],
      ["agent", () => createAgentAction(form({ code: "x", name: "x", payPerBiri: "1" }))],
      [
        "record",
        () =>
          createRecordAction(
            form({ bookId: FIX.bookId, agentId: FIX.agentId, weekStart: W3 }),
          ),
      ],
      ["entries", () => saveEntriesAction(form({ recordId: FIX.recordId, bookId: FIX.bookId }))],
      ["final", () => saveFinalAction(form({ recordId: FIX.recordId, bookId: FIX.bookId }))],
      ["close", () => closeRecordAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId }))],
    ];
    for (const [label, run] of attempts) {
      await expect(run(), label).rejects.toMatchObject({ name: "PermissionDenied" });
    }
  });
});

describe("createBookAction / assignBookAction", () => {
  it("rejects a missing code with err=book_code", async () => {
    await createBookAction(form({ code: "", name: "Book" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/registers?err=book_code");
  });

  it("rejects a duplicate code with err=book_dup", async () => {
    await createBookAction(form({ code: FIX.bookCode, name: "Dupe" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/registers?err=book_dup");
  });

  it("creates a book and audits it", async () => {
    await createBookAction(form({ code: `${PREFIX}BOOK`, name: "Action Book" })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/registers?msg=book_created");
    const book = await prisma.registerBook.findFirstOrThrow({ where: { code: `${PREFIX}BOOK` } });
    expect(book.staffAccountId).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "register_book_created", entityId: book.id },
    });
    expect(audit).not.toBeNull();
  });

  it("assigns a book and records before/after", async () => {
    await createBookAction(form({ code: `${PREFIX}BOOK2`, name: "Action Book 2" })).catch(
      () => undefined,
    );
    const book = await prisma.registerBook.findFirstOrThrow({ where: { code: `${PREFIX}BOOK2` } });

    await assignBookAction(form({ id: book.id, staffAccountId: FIX.ownerId })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/registers?msg=book_assigned");
    const after = await prisma.registerBook.findFirstOrThrow({ where: { id: book.id } });
    expect(after.staffAccountId).toBe(FIX.ownerId);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "register_book_assigned", entityId: book.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ staffAccountId: FIX.ownerId });
  });

  it("rejects an empty id with err=book_code", async () => {
    await assignBookAction(form({ id: "", staffAccountId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/registers?err=book_code");
  });
});

describe("createAgentAction", () => {
  it("rejects a negative pay rate with err=bad_qty", async () => {
    await createAgentAction(
      form({ code: `${PREFIX}AG`, name: "Act Agent", payPerBiri: "-1" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/registers?err=bad_qty");
  });

  it("rejects a duplicate code with err=agent_dup", async () => {
    await createAgentAction(
      form({ code: FIX.agentCode, name: "Dupe", payPerBiri: "0.2" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/registers?err=agent_dup");
  });

  it("creates an agent, parsing a BENGALI pay rate", async () => {
    await createAgentAction(
      form({ code: `${PREFIX}AG2`, name: "Act Agent 2", payPerBiri: "০.২৫" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/registers?msg=agent_created");
    const agent = await prisma.agent.findFirstOrThrow({ where: { code: `${PREFIX}AG2` } });
    expect(Number(agent.payPerBiri)).toBe(0.25);
  });
});

describe("createRecordAction", () => {
  it("creates a record and redirects into it", async () => {
    await createRecordAction(
      form({ bookId: FIX.bookId, agentId: FIX.agentId, weekStart: W3 }),
    ).catch(() => undefined);

    const target = lastRedirect() ?? "";
    expect(target.startsWith(`/registers/${FIX.bookId}/`)).toBe(true);
    expect(target.endsWith("?msg=record_created")).toBe(true);
    expect(target).not.toContain("err=");
  });

  it("maps a duplicate week to err=record_exists", async () => {
    await createRecordAction(
      form({ bookId: FIX.bookId, agentId: FIX.agentId, weekStart: FIX.weekStart }),
    ).catch(() => undefined);
    // Record errors bounce back to the BOOK, not the book list.
    expect(lastRedirect()).toBe(`/registers/${FIX.bookId}?err=record_exists`);
  });

  it("maps a bad date to err=bad_date", async () => {
    await createRecordAction(
      form({ bookId: FIX.bookId, agentId: FIX.agentId, weekStart: "nonsense" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`/registers/${FIX.bookId}?err=bad_date`);
  });

  it("maps an unknown agent to err=not_found", async () => {
    await createRecordAction(
      form({ bookId: FIX.bookId, agentId: "ghost", weekStart: W3 }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`/registers/${FIX.bookId}?err=not_found`);
  });
});

describe("saveEntriesAction", () => {
  function entries(dates: string[], nets: string[], scraps: string[]): FormData {
    const fd = form({ recordId: FIX.recordId, bookId: FIX.bookId });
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
    await saveEntriesAction(form({ recordId: FIX.recordId, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });
});

describe("addMovementAction / addPaymentAction", () => {
  it("adds a movement, parsing a BENGALI qty", async () => {
    await addMovementAction(
      form({
        recordId: FIX.recordId,
        bookId: FIX.bookId,
        kind: "opening",
        stockItemId: FIX.itemId,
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
  });

  it("maps a zero qty to err=bad_qty", async () => {
    await addMovementAction(
      form({
        recordId: FIX.recordId,
        bookId: FIX.bookId,
        kind: "received",
        stockItemId: FIX.itemId,
        qty: "0",
      }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });

  it("adds a payment, parsing a BENGALI amount", async () => {
    await addPaymentAction(
      form({
        recordId: FIX.recordId,
        bookId: FIX.bookId,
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
      form({ recordId: FIX.recordId, bookId: FIX.bookId, kind: "advance", amount: "-5" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe(`${recPath}?err=bad_qty`);
  });
});

describe("final -> close -> reopen", () => {
  it("refuses to finalise a record with no entries", async () => {
    await saveFinalAction(form({ recordId: FIX.recordId, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?err=no_entries`);
  });

  it("finalises, then refuses a second time", async () => {
    await saveEntriesAction(
      (() => {
        const fd = form({ recordId: FIX.recordId, bookId: FIX.bookId });
        fd.append("date", "2026-12-01");
        fd.append("net", "১০০০");
        fd.append("scrap", "১০০");
        return fd;
      })(),
    ).catch(() => undefined);

    await saveFinalAction(form({ recordId: FIX.recordId, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?msg=final`);

    await saveFinalAction(form({ recordId: FIX.recordId, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${recPath}?err=final`);
  });

  it("refuses to close a draft with err=not_final", async () => {
    await closeRecordAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${rec2Path}?err=not_final`);
  });

  it("closes a final record into a snapshot", async () => {
    const fd = form({ recordId: FIX.recordId2, bookId: FIX.bookId });
    fd.append("date", FIX.week2Start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
    await saveFinalAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
      () => undefined,
    );

    await closeRecordAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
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
    const fd = form({ recordId: FIX.recordId2, bookId: FIX.bookId });
    fd.append("date", FIX.week2Start);
    fd.append("net", "১০০০");
    fd.append("scrap", "১০০");
    await saveEntriesAction(fd).catch(() => undefined);
    await saveFinalAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    await closeRecordAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
      () => undefined,
    );

    actAs("no-such-user");
    await reopenRecordAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${rec2Path}?err=forbidden`);

    actAs(FIX.userId);
    await reopenRecordAction(form({ recordId: FIX.recordId2, bookId: FIX.bookId })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe(`${rec2Path}?msg=reopened`);
    const record = await prisma.weeklyRecord.findFirstOrThrow({ where: { id: FIX.recordId2 } });
    expect(record.status).toBe("open");
    expect(record.isFinal).toBe(false);
  });
});
