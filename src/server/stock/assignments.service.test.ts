import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  createBiriAssignment,
  listAssignments,
  listOpenAssignments,
  receiveBiriFromAgent,
} from "@/server/stock/assignments";
import { createBatchReceipt, listBatchReceipts } from "@/server/stock/batch-receipts";
import { createPackagingAgent, PackagingAgentError } from "@/server/packaging-agents";

import { FIX, resetBalances, seedFixtures } from "../../../test/service-fixtures";

/**
 * Agent Biri + Packaged Product pipeline tests (stock split 2026-12-17).
 *
 * The three steps each own one movement:
 *   receive  -> biri_received   IN
 *   assign   -> to_packaging     OUT  (atomic oversell guard)
 *   receipt  -> from_packaging   IN   (+ fulfils the assignment)
 *
 * StockMovement is append-only, so every assertion is scoped to the row the
 * call RETURNED or to refType/refId, never to a global count.
 */

const AGENT_CODE = "SVC-PK-1";

beforeAll(seedFixtures);

beforeEach(async () => {
  await resetBalances();
  // Assignments/receipts are plain rows; movements are append-only and stay.
  await prisma.packagingBatchReceipt.deleteMany({});
  await prisma.biriAssignment.deleteMany({});
  await prisma.packagingAgent.deleteMany({ where: { code: { startsWith: "SVC-" } } });
});

async function packagingAgent(): Promise<string> {
  const a = await createPackagingAgent({ code: AGENT_CODE, name: "Pack One", actorId: FIX.userId });
  return a.id;
}

async function balance(): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

describe("receiveBiriFromAgent", () => {
  it("posts a biri_received IN movement", async () => {
    const { movementId } = await receiveBiriFromAgent({
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 120,
      agentName: "AG-01",
      enteredById: FIX.userId,
    });

    const row = await prisma.stockMovement.findUniqueOrThrow({ where: { id: movementId } });
    expect(row.kind).toBe("biri_received");
    expect(Number(row.quantity)).toBe(120);
    expect(row.note).toContain("AG-01");
    expect(await balance()).toBe(120);
  });

  it("rejects a non-positive qty", async () => {
    await expect(
      receiveBiriFromAgent({
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: 0,
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("maps an unknown item to bad_item, not a 500", async () => {
    await expect(
      receiveBiriFromAgent({
        stockItemId: "ghost",
        warehouseId: FIX.warehouseId,
        qty: 5,
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "bad_item" });
  });
});

describe("createBiriAssignment", () => {
  it("posts the OUT movement and stamps it with the assignment id", async () => {
    await receiveBiriFromAgent({
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 500,
      enteredById: FIX.userId,
    });

    const agentId = await packagingAgent();
    const { assignmentId, movementId } = await createBiriAssignment({
      packagingAgentId: agentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 200,
      enteredById: FIX.userId,
    });

    const movement = await prisma.stockMovement.findUniqueOrThrow({ where: { id: movementId } });
    expect(movement.kind).toBe("to_packaging");
    expect(movement.refType).toBe("biri_assignment");
    expect(movement.refId).toBe(assignmentId);

    const assignment = await prisma.biriAssignment.findUniqueOrThrow({
      where: { id: assignmentId },
    });
    expect(assignment.movementId).toBe(movementId);
    expect(assignment.status).toBe("open");

    expect(await balance()).toBe(300); // 500 received − 200 assigned
  });

  it("blocks an oversell atomically (the floor lives in the WHERE clause)", async () => {
    const agentId = await packagingAgent();
    await expect(
      createBiriAssignment({
        packagingAgentId: agentId,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: 10, // nothing received yet
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "insufficient" });

    // No half-posted assignment: the transaction rolled back.
    expect(await prisma.biriAssignment.count()).toBe(0);
    expect(await balance()).toBe(0);
  });

  it("rejects an unknown packaging agent", async () => {
    await expect(
      createBiriAssignment({
        packagingAgentId: "ghost",
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: 1,
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  it("lists open assignments only", async () => {
    const agentId = await packagingAgent();
    await receiveBiriFromAgent({
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 10,
      enteredById: FIX.userId,
    });
    const { assignmentId } = await createBiriAssignment({
      packagingAgentId: agentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 10,
      enteredById: FIX.userId,
    });

    expect(await listOpenAssignments()).toHaveLength(1);
    expect(await listAssignments()).toHaveLength(1);

    await prisma.biriAssignment.update({
      where: { id: assignmentId },
      data: { status: "completed", completedAt: new Date() },
    });
    expect(await listOpenAssignments()).toHaveLength(0);
    expect(await listAssignments()).toHaveLength(1);
  });
});

describe("createBatchReceipt", () => {
  it("posts the IN movement and fulfils the linked assignment", async () => {
    const agentId = await packagingAgent();
    await receiveBiriFromAgent({
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 100,
      enteredById: FIX.userId,
    });
    const { assignmentId } = await createBiriAssignment({
      packagingAgentId: agentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 100,
      enteredById: FIX.userId,
    });

    const { receiptId, movementId } = await createBatchReceipt({
      entryDateIso: "2026-12-03",
      batchNo: "B-2026-12-03-001",
      assignmentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 80,
      enteredById: FIX.userId,
    });

    const movement = await prisma.stockMovement.findUniqueOrThrow({ where: { id: movementId } });
    expect(movement.kind).toBe("from_packaging");
    expect(movement.refType).toBe("packaging_batch_receipt");
    expect(movement.refId).toBe(receiptId);

    const assignment = await prisma.biriAssignment.findUniqueOrThrow({
      where: { id: assignmentId },
    });
    expect(assignment.status).toBe("completed");
    expect(assignment.completedAt).not.toBeNull();

    expect(await listBatchReceipts()).toHaveLength(1);
    expect(await balance()).toBe(80); // 100 out to the agent, 80 packaged back
  });

  it("refuses to fulfil an assignment twice", async () => {
    const agentId = await packagingAgent();
    await receiveBiriFromAgent({
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 10,
      enteredById: FIX.userId,
    });
    const { assignmentId } = await createBiriAssignment({
      packagingAgentId: agentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 10,
      enteredById: FIX.userId,
    });

    await createBatchReceipt({
      entryDateIso: "2026-12-03",
      assignmentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 10,
      enteredById: FIX.userId,
    });

    await expect(
      createBatchReceipt({
        entryDateIso: "2026-12-04",
        assignmentId,
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: 10,
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "not_open" });
  });

  it("accepts a standalone receipt (no assignment)", async () => {
    const agentId = await packagingAgent();
    const { receiptId } = await createBatchReceipt({
      entryDateIso: "2026-12-03",
      packagingAgentId: agentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 30,
      enteredById: FIX.userId,
    });
    const row = await prisma.packagingBatchReceipt.findUniqueOrThrow({
      where: { id: receiptId },
    });
    expect(row.assignmentId).toBeNull();
    expect(row.packagingAgentId).toBe(agentId);
    expect(await balance()).toBe(30);
  });

  it("rejects a bad date and a bad qty", async () => {
    await expect(
      createBatchReceipt({
        entryDateIso: "nope",
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: 1,
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "bad_date" });

    await expect(
      createBatchReceipt({
        entryDateIso: "2026-12-03",
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        qty: -1,
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "bad_qty" });
  });

  it("writes an audit row", async () => {
    const { receiptId } = await createBatchReceipt({
      entryDateIso: "2026-12-03",
      batchNo: "B-1",
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 5,
      enteredById: FIX.userId,
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: "packaging_batch_received", entityId: receiptId },
    });
    expect(audit?.after).toMatchObject({ batchNo: "B-1" });
  });
});

describe("createPackagingAgent", () => {
  it("creates and audits", async () => {
    const { id } = await createPackagingAgent({
      code: "SVC-PK-2",
      name: "Pack Two",
      actorId: FIX.userId,
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: "packaging_agent_created", entityId: id },
    });
    expect(audit?.after).toMatchObject({ code: "SVC-PK-2" });
  });

  it("rejects a duplicate code and blank input", async () => {
    await createPackagingAgent({ code: "SVC-PK-DUP", name: "X", actorId: FIX.userId });
    await expect(
      createPackagingAgent({ code: "SVC-PK-DUP", name: "Y", actorId: FIX.userId }),
    ).rejects.toMatchObject({ code: "dup" });
    await expect(
      createPackagingAgent({ code: "  ", name: "Y", actorId: FIX.userId }),
    ).rejects.toBeInstanceOf(PackagingAgentError);
  });
});
