import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { correctPackagingAction, createPackagingAction } from "./actions";

/**
 * Tests for the packaging SERVER ACTIONS (PLAN M7).
 *
 * Actions report success and failure purely through `redirect()` targets, so
 * that is what these assert on - alongside the real permission check and the
 * real database write, neither of which is mocked (see vitest.setup.ts).
 *
 * The Bengali-digit case is the P8 requirement end to end: the browser sends
 * raw text because HTML type=number cannot hold ০-৯, and the action must turn
 * "৭" into 7 rather than NaN.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.packagingEntry.deleteMany({});
});

const base = {
  entryDate: "2026-12-01",
  bindu: "100",
  gram: "50",
  filter: "25",
  other: "5",
  bag: "10",
  work: "500",
  payDate: "",
  payAmount: "200",
  remarks: "",
};

describe("createPackagingAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createPackagingAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without packaging.entry", async () => {
    actAs("no-such-user"); // no roles -> no permissions
    await expect(createPackagingAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("stores the entry and redirects to the list with msg=created", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    const rows = await prisma.packagingEntry.findMany();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].totalPic)).toBe(180); // 100+50+25+5, bag excluded
    expect(Number(rows[0].balance)).toBe(300); // 0 + 500 − 200
    expect(rows[0].enteredById).toBe(FIX.userId);
  });

  it("parses BENGALI digits typed into the form", async () => {
    await createPackagingAction(
      form({
        ...base,
        bindu: "১০০",
        gram: "৫০",
        filter: "২৫",
        other: "০",
        work: "৫০০",
        payAmount: "২০০",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=created");
    const rows = await prisma.packagingEntry.findMany();
    expect(Number(rows[0].totalPic)).toBe(175); // 100+50+25+0
    expect(Number(rows[0].work)).toBe(500);
    expect(Number(rows[0].balance)).toBe(300);
  });

  it("rejects an unparseable date with err=date", async () => {
    await createPackagingAction(form({ ...base, entryDate: "not-a-date" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/packaging?err=date");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("rejects a negative quantity with err=qty", async () => {
    await createPackagingAction(form({ ...base, work: "-10" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/packaging?err=qty");
    expect(await prisma.packagingEntry.count()).toBe(0);
  });

  it("rejects a duplicate day with err=date", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);
    await createPackagingAction(form({ ...base, work: "999" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=date");
    expect(await prisma.packagingEntry.count()).toBe(1); // first one survived
  });
});

describe("correctPackagingAction", () => {
  it("refuses a user without data.correct (admin-only, PLAN M10)", async () => {
    const created = await createPackagingAction(form(base)).catch(() => undefined);
    expect(created).toBeUndefined();
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    actAs("no-such-user");
    await expect(
      correctPackagingAction(form({ id: entry.id, ...base, work: "900" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });

    const after = await prisma.packagingEntry.findFirstOrThrow({ where: { id: entry.id } });
    expect(Number(after.work)).toBe(500); // unchanged
  });

  it("rejects an empty id with err=qty", async () => {
    await correctPackagingAction(form({ ...base, id: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/packaging?err=qty");
  });

  it("applies the correction and redirects with msg=corrected", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...base, bindu: "200", work: "700" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?msg=corrected");
    const after = await prisma.packagingEntry.findFirstOrThrow({ where: { id: entry.id } });
    expect(Number(after.bindu)).toBe(200);
    expect(Number(after.totalPic)).toBe(280); // 200+50+25+5 recomputed
    expect(Number(after.balance)).toBe(500); // 0 + 700 − 200

    const audit = await prisma.auditLog.findFirst({
      where: { action: "packaging_entry_corrected", entityId: entry.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
  });

  it("maps a bad date to err=date", async () => {
    await createPackagingAction(form(base)).catch(() => undefined);
    const entry = await prisma.packagingEntry.findFirstOrThrow({});

    await correctPackagingAction(
      form({ id: entry.id, ...base, entryDate: "nonsense" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging?err=date");
  });
});
