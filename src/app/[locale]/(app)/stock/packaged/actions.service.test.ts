import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, seedFixtures } from "@test/service-fixtures";

import { createBatchReceiptAction } from "./actions";

/**
 * Stock → Packaged Product action tests (stock split 2026-12-17).
 *
 * The last hop: `from_packaging` IN, gated by stock.receive, optionally
 * fulfilling an open assignment in the same transaction.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  await prisma.packagingBatchReceipt.deleteMany({});
  await prisma.biriAssignment.deleteMany({});
  await prisma.packagingAgent.deleteMany({ where: { code: { startsWith: "SVC-" } } });
});

function receiptForm(overrides: Record<string, string> = {}, qty = "৯০"): FormData {
  return form({
    entryDate: "2026-12-05",
    batchNo: "B-2026-12-05-001",
    packagingAgentId: "",
    assignmentId: "",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    qty,
    note: "",
    ...overrides,
  });
}

async function balance(): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

describe("createBatchReceiptAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createBatchReceiptAction(receiptForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without stock.receive", async () => {
    const before = await prisma.stockMovement.count({ where: { kind: "from_packaging" } });
    actAs("no-such-user");
    await expect(createBatchReceiptAction(receiptForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.stockMovement.count({ where: { kind: "from_packaging" } })).toBe(before);
  });

  it("stores the receipt, posts the IN movement and parses BENGALI digits", async () => {
    await createBatchReceiptAction(receiptForm({}, "৯০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/packaged?msg=received");
    expect(await balance()).toBe(90);

    const receipt = await prisma.packagingBatchReceipt.findFirstOrThrow({});
    expect(receipt.batchNo).toBe("B-2026-12-05-001");

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { kind: "from_packaging", refId: receipt.id },
    });
    expect(movement.refType).toBe("packaging_batch_receipt");
    expect(Number(movement.quantity)).toBe(90);
  });

  it("fulfils the linked assignment in the same transaction", async () => {
    const agent = await prisma.packagingAgent.create({
      data: { code: "SVC-PK-R", name: "Pack" },
    });
    const assignment = await prisma.biriAssignment.create({
      data: {
        packagingAgentId: agent.id,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        quantity: 50,
        enteredById: FIX.userId,
      },
    });

    await createBatchReceiptAction(receiptForm({ assignmentId: assignment.id }, "৫০")).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/stock/packaged?msg=received");
    const fresh = await prisma.biriAssignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(fresh.status).toBe("completed");
    expect(fresh.completedAt).not.toBeNull();
  });

  it("refuses an assignment that is already completed (err=not_open)", async () => {
    const agent = await prisma.packagingAgent.create({
      data: { code: "SVC-PK-R2", name: "Pack" },
    });
    const assignment = await prisma.biriAssignment.create({
      data: {
        packagingAgentId: agent.id,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        quantity: 50,
        status: "completed",
        enteredById: FIX.userId,
      },
    });

    await createBatchReceiptAction(receiptForm({ assignmentId: assignment.id })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/stock/packaged?err=not_open");
    expect(await prisma.packagingBatchReceipt.count()).toBe(0);
  });

  it("maps a bad date to err=date and an empty form to err=empty", async () => {
    await createBatchReceiptAction(receiptForm({ entryDate: "nonsense" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/packaged?err=date");

    await createBatchReceiptAction(receiptForm({ stockItemId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/packaged?err=empty");
  });

  it("maps a zero qty to err=bad_qty without touching stock", async () => {
    await createBatchReceiptAction(receiptForm({}, "0")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/packaged?err=bad_qty");
    expect(await balance()).toBe(0);
  });

  it("maps an unknown packaging agent to err=not_found", async () => {
    await createBatchReceiptAction(receiptForm({ packagingAgentId: "ghost" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/stock/packaged?err=not_found");
    expect(await prisma.packagingBatchReceipt.count()).toBe(0);
  });
});
