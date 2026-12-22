import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  PackagingError,
  countPackagingEntries,
  correctPackagingEntry,
  createPackagingEntry,
  listPackagingEntries,
  type PackagingInput,
} from "@/server/packaging";

import { FIX, seedFixtures } from "../../test/service-fixtures";

/**
 * Service tests for the packaging register (PLAN M5/M7).
 *
 * Two server-computed invariants the client's spreadsheet relies on:
 *   Total Pic = bindu + gram + filter + other   (never taken from the client)
 *   Balance   = previous balance + work − pay   (running, in date order)
 *
 * and the correction cascade: fixing one day must recompute every later day,
 * atomically.
 *
 * Stock split (2026-12-17): an entry is MONEY + COUNTS ONLY. It posts no
 * movement - the OUT lives on a BiriAssignment (Agent Biri menu) and the IN
 * on a PackagingBatchReceipt (Packaged Product menu) - so the old stock-draw
 * suite is replaced by a pin that an entry can never move stock.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  // Packaging rows are not append-only, and the running balance reads the
  // WHOLE table (previousBalance is not scoped to a user), so start clean.
  await prisma.packagingEntry.deleteMany({});
});

function entry(entryDateIso: string, patch: Partial<PackagingInput> = {}): PackagingInput {
  return {
    entryDateIso,
    packagingAgentId: FIX.packagingAgentId,
    bindu: 0,
    gram: 0,
    filter: 0,
    other: 0,
    bag: 0,
    work: 0,
    payAmount: 0,
    actorId: FIX.userId,
    ...patch,
  };
}

const balanceOf = async (iso: string, agentId: string = FIX.packagingAgentId): Promise<number> => {
  const row = await prisma.packagingEntry.findFirst({
    where: { entryDate: new Date(iso), packagingAgentId: agentId },
  });
  return row ? Number(row.balance) : Number.NaN;
};

describe("createPackagingEntry validation", () => {
  it("rejects an unparseable date", async () => {
    await expect(createPackagingEntry(entry("not-a-date"))).rejects.toBeInstanceOf(PackagingError);
    await expect(createPackagingEntry(entry("not-a-date"))).rejects.toMatchObject({
      code: "bad_date",
    });
  });

  it.each(["bindu", "gram", "filter", "other", "bag", "work", "payAmount"] as const)(
    "rejects a negative %s",
    async (field) => {
      await expect(
        createPackagingEntry(entry("2026-12-01", { [field]: -1 })),
      ).rejects.toMatchObject({ code: "bad_qty" });
    },
  );

  it("rejects a non-finite quantity", async () => {
    await expect(
      createPackagingEntry(entry("2026-12-01", { work: Number.NaN })),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("allows one row per agent per date (the sheet is day-wise)", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 100 }));
    await expect(createPackagingEntry(entry("2026-12-01", { work: 200 }))).rejects.toMatchObject({
      code: "bad_date",
    });
    // Another agent may well have the same day: the rule is per agent.
    await expect(
      createPackagingEntry(
        entry("2026-12-01", { work: 200, packagingAgentId: FIX.packagingAgentId2 }),
      ),
    ).resolves.toMatchObject({ packagingAgentId: FIX.packagingAgentId2 });
  });

  it("rejects an unknown packaging agent", async () => {
    await expect(
      createPackagingEntry(entry("2026-12-01", { packagingAgentId: "no-such-agent" })),
    ).rejects.toMatchObject({ code: "bad_agent" });
    expect(await prisma.packagingEntry.count()).toBe(0);
  });
});

describe("server-computed totals", () => {
  it("sums bindu+gram+filter+other into totalPic and ignores bag", async () => {
    const created = await createPackagingEntry(
      entry("2026-12-01", { bindu: 100, gram: 50, filter: 25, other: 5, bag: 999, work: 0 }),
    );
    expect(Number(created.totalPic)).toBe(180);
    expect(Number(created.bag)).toBe(999); // stored, but not part of Total Pic
  });

  it("rounds totalPic to 3 decimals", async () => {
    const created = await createPackagingEntry(
      entry("2026-12-01", { bindu: 0.1, gram: 0.2, filter: 0.3, other: 0 }),
    );
    expect(Number(created.totalPic)).toBe(0.6);
  });

  it("computes balance as previous + work − pay, in date order", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 500, payAmount: 200 }));
    await createPackagingEntry(entry("2026-12-02", { work: 300, payAmount: 0 }));

    expect(await balanceOf("2026-12-01")).toBe(300); // 0 + 500 − 200
    expect(await balanceOf("2026-12-02")).toBe(600); // 300 + 300
  });

  it("keeps each agent's balance chain separate", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 500, payAmount: 200 }));
    await createPackagingEntry(
      entry("2026-12-01", { work: 100, packagingAgentId: FIX.packagingAgentId2 }),
    );
    await createPackagingEntry(
      entry("2026-12-02", { work: 50, packagingAgentId: FIX.packagingAgentId2 }),
    );

    // Agent 1: 300 and nothing on the 2nd - agent 2's rows never bleed in.
    expect(await balanceOf("2026-12-01")).toBe(300);
    expect(await balanceOf("2026-12-02", FIX.packagingAgentId2)).toBe(150); // its own chain: 100 + 50
    expect(await balanceOf("2026-12-02")).toBe(Number.NaN); // agent 1 has no row that day
  });

  it("rounds money to 2 decimals", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 100.005 }));
    expect(await balanceOf("2026-12-01")).toBe(100.01);
  });

  it("writes an audit row", async () => {
    const created = await createPackagingEntry(entry("2026-12-01", { work: 500, bindu: 40 }));
    const audit = await prisma.auditLog.findFirst({
      where: { action: "packaging_entry_created", entityId: created.id },
    });
    expect(audit?.after).toMatchObject({ totalPic: 40, work: 500, balance: 500 });
  });
});

describe("an entry never moves stock", () => {
  it("posts no movement for any entry (stock lives in menus 2 and 3)", async () => {
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 1000 },
    });
    const before = await prisma.stockMovement.count({ where: { refType: "packaging_entry" } });

    await createPackagingEntry(entry("2026-12-01", { bindu: 120, work: 500 }));

    expect(await prisma.packagingEntry.count()).toBe(1);
    expect(await prisma.stockMovement.count({ where: { refType: "packaging_entry" } })).toBe(before);

    const balance = await prisma.stockBalance.findUnique({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
    });
    expect(Number(balance?.quantity)).toBe(1000);

    // Put the fixture balance back: other suites assume the seeded value.
    await prisma.stockBalance.update({
      where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
      data: { quantity: 0 },
    });
  });
});

describe("listPackagingEntries", () => {
  it("returns newest first, honours take, and only lists the asked agent", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 100 }));
    await createPackagingEntry(entry("2026-12-02", { work: 200 }));
    await createPackagingEntry(
      entry("2026-12-03", { work: 300, packagingAgentId: FIX.packagingAgentId2 }),
    );

    const rows = await listPackagingEntries(1, 0, {
      packagingAgentId: FIX.packagingAgentId,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].entryDate.toISOString().slice(0, 10)).toBe("2026-12-02");
    expect(rows[0].enteredBy?.name).toBe("Service Fixture");

    const all = await listPackagingEntries(60, 0, {
      packagingAgentId: FIX.packagingAgentId,
    });
    expect(all).toHaveLength(2); // agent 2's row is never listed here

    expect(
      await countPackagingEntries({ packagingAgentId: FIX.packagingAgentId2 }),
    ).toBe(1);
  });
});

describe("correctPackagingEntry", () => {
  it("rejects an unknown entry", async () => {
    await expect(correctPackagingEntry("no-such-id", {}, FIX.userId)).rejects.toMatchObject({
      code: "missing",
    });
  });

  it("recomputes totalPic from the patched fields", async () => {
    const created = await createPackagingEntry(
      entry("2026-12-01", { bindu: 10, gram: 10, filter: 10, other: 10 }),
    );
    const updated = await correctPackagingEntry(created.id, { bindu: 100 }, FIX.userId);
    expect(Number(updated.totalPic)).toBe(130); // 100 + 10 + 10 + 10
  });

  it("cascades the running balance to every later day", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 500 }));
    await createPackagingEntry(entry("2026-12-02", { work: 200 }));
    await createPackagingEntry(entry("2026-12-03", { work: 100 }));
    expect([await balanceOf("2026-12-01"), await balanceOf("2026-12-02"), await balanceOf("2026-12-03")]).toEqual([
      500, 700, 800,
    ]);

    const first = await prisma.packagingEntry.findFirst({ where: { entryDate: new Date("2026-12-01") } });
    await correctPackagingEntry(first!.id, { work: 700 }, FIX.userId);

    expect(await balanceOf("2026-12-01")).toBe(700);
    expect(await balanceOf("2026-12-02")).toBe(900); // 700 + 200
    expect(await balanceOf("2026-12-03")).toBe(1000); // 900 + 100
  });

  it("leaves later days alone when only the last day changes", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 500 }));
    await createPackagingEntry(entry("2026-12-02", { work: 200 }));
    const second = await prisma.packagingEntry.findFirst({ where: { entryDate: new Date("2026-12-02") } });

    await correctPackagingEntry(second!.id, { payAmount: 50 }, FIX.userId);

    expect(await balanceOf("2026-12-01")).toBe(500); // untouched
    expect(await balanceOf("2026-12-02")).toBe(650); // prev 500 + work 200 − pay 50
  });

  it("audits the before/after values and how many rows cascaded", async () => {
    await createPackagingEntry(entry("2026-12-01", { work: 500 }));
    await createPackagingEntry(entry("2026-12-02", { work: 200 }));
    const first = await prisma.packagingEntry.findFirst({ where: { entryDate: new Date("2026-12-01") } });

    await correctPackagingEntry(first!.id, { work: 900 }, FIX.userId);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "packaging_entry_corrected", entityId: first!.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.before).toMatchObject({ work: 500, balance: 500 });
    expect(audit?.after).toMatchObject({ work: 900, balance: 900, cascaded: 1 });
    expect(audit?.accountId).toBe(FIX.userId);
  });
});
