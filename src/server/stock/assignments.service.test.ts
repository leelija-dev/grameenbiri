import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { createBiriAssignment, listAssignments } from "@/server/stock/assignments";
import { createPackagingAgent } from "@/server/packaging-agents";
import { createMovement } from "@/server/stock/movements";

import { FIX, UOM, resetBalances, seedFixtures } from "../../../test/service-fixtures";

/**
 * Agent Biri pipeline tests (stock split 2026-12-17).
 *
 * Two steps own a movement:
 *   daily entries -> biri_received   IN   (the agent statement's sheet posts
 *                                          them; tests seed the inflow)
 *   assign        -> to_packaging     OUT  (atomic oversell guard)
 *
 * The third step of the old pipeline (batch receipt -> from_packaging IN)
 * is GONE with the Packaged Product receipt tab (client request 2026-12-21),
 * so nothing here completes an assignment any more.
 *
 * StockMovement is append-only, so every assertion is scoped to the row the
 * call RETURNED or to refType/refId, never to a global count.
 */

const AGENT_CODE = "SVC-PK-1";

beforeAll(seedFixtures);

beforeEach(async () => {
  await resetBalances();
  // Assignments are plain rows; movements are append-only and stay.
  await prisma.biriAssignment.deleteMany({});
  // Entries reference agents ON DELETE RESTRICT (20261222 migration) - clear
  // them first or the agent delete below is blocked by the FK. This suite's
  // own rows carry the generated PA- prefix; fixtures carry SVC-.
  const ours = {
    OR: [{ code: { startsWith: "SVC-" } }, { code: { startsWith: "PA-" } }],
  };
  await prisma.packagingEntry.deleteMany({ where: { packagingAgent: ours } });
  await prisma.packagingAgent.deleteMany({ where: ours });
});

/** Put finished biri in the fixture warehouse (what daily entries do in prod). */
async function seedBiri(qty: number): Promise<void> {
  await createMovement({
    kind: "biri_received",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    lines: [{ uomId: UOM.gram, qty }],
    enteredById: FIX.userId,
  });
}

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

describe("createBiriAssignment", () => {
  it("posts the OUT movement and stamps it with the assignment id", async () => {
    await seedBiri(500);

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
    await seedBiri(10);
    const { assignmentId } = await createBiriAssignment({
      packagingAgentId: agentId,
      stockItemId: FIX.itemId,
      warehouseId: FIX.warehouseId,
      qty: 10,
      enteredById: FIX.userId,
    });

    expect(await listAssignments(50, 0, { status: "open" })).toHaveLength(1);
    expect(await listAssignments()).toHaveLength(1);

    await prisma.biriAssignment.update({
      where: { id: assignmentId },
      data: { status: "completed", completedAt: new Date() },
    });
    expect(await listAssignments(50, 0, { status: "open" })).toHaveLength(0);
    expect(await listAssignments()).toHaveLength(1);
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

  it("rejects a duplicate code", async () => {
    await createPackagingAgent({ code: "SVC-PK-DUP", name: "X", actorId: FIX.userId });
    await expect(
      createPackagingAgent({ code: "SVC-PK-DUP", name: "Y", actorId: FIX.userId }),
    ).rejects.toMatchObject({ code: "dup" });
  });

  it("mints the next free PA-### when the app omits the code", async () => {
    // The dialog no longer collects a code (client request 2026-12-22), so
    // this is the path every real create takes.
    const a = await createPackagingAgent({ name: "Minted One", actorId: FIX.userId });
    const b = await createPackagingAgent({ name: "Minted Two", actorId: FIX.userId });

    const rows = await prisma.packagingAgent.findMany({
      where: { id: { in: [a.id, b.id] } },
      select: { code: true },
    });
    expect(rows.map((r) => r.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^PA-\d{3,}$/)]),
    );
    expect(new Set(rows.map((r) => r.code)).size).toBe(2);
  });
});
