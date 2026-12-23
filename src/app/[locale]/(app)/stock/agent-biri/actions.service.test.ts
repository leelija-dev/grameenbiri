import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { createMovement } from "@/server/stock/movements";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, UOM, resetBalances, seedFixtures } from "@test/service-fixtures";

import { assignBiriAction } from "./actions";

/**
 * Stock → Agent Biri action tests (stock split 2026-12-17).
 *
 * One movement action lives here: `to_packaging` (OUT). The `biri_received`
 * IN side has no action any more (client request 2026-12-21 - the agent
 * statement's daily entries post those inflows), so tests seed it with a
 * direct movement instead. The permission gate is stock.assign - and it is
 * not granted to a role-less probe user. (The packaging-agent dialogs moved
 * to /packaging-agents with their own action tests, client request
 * 2026-12-21.)
 */

const PK_AGENT = "SVC-PK-ACT";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  await prisma.packagingBatchReceipt.deleteMany({});
  await prisma.biriAssignment.deleteMany({});
  // Entries reference agents ON DELETE RESTRICT (20261222 migration) - clear
  // them first or the agent delete below is blocked by the FK.
  await prisma.packagingEntry.deleteMany({
    where: { packagingAgent: { code: { startsWith: "SVC-" } } },
  });
  await prisma.packagingAgent.deleteMany({ where: { code: { startsWith: "SVC-" } } });
});

/** Put finished biri in the fixture warehouse (what daily entries do in prod).
 *  Returns the inflow's id - the assignment can be booked against it. */
async function seedBiri(qty: number): Promise<string> {
  const { movementId } = await createMovement({
    kind: "biri_received",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    lines: [{ uomId: UOM.gram, qty }],
    enteredById: FIX.userId,
  });
  return movementId;
}

function assignForm(overrides: Record<string, string> = {}, qty = "১০"): FormData {
  return form({
    packagingAgentId: overrides.packagingAgentId ?? "",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    qty,
    receivedMovementId: "",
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

async function agentId(code = PK_AGENT): Promise<string> {
  const a = await prisma.packagingAgent.create({ data: { code, name: "Pack" } });
  return a.id;
}

describe("assignBiriAction", () => {
  it("refuses a user without stock.assign", async () => {
    actAs("no-such-user");
    await expect(assignBiriAction(assignForm({ packagingAgentId: "x" }))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.biriAssignment.count()).toBe(0);
  });

  it("posts the OUT movement and links it to the assignment", async () => {
    const id = await agentId();
    await seedBiri(100);

    await assignBiriAction(assignForm({ packagingAgentId: id }, "৪০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/agent-biri?msg=assigned");
    expect(await balance()).toBe(60); // 100 received − 40 assigned

    const assignment = await prisma.biriAssignment.findFirstOrThrow({
      where: { packagingAgentId: id },
    });
    expect(assignment.status).toBe("open");

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { kind: "to_packaging", refId: assignment.id },
    });
    expect(movement.refType).toBe("biri_assignment");
    expect(Number(movement.quantity)).toBe(40);
  });

  it("blocks an oversell with err=insufficient and leaves no assignment", async () => {
    const id = await agentId();
    await assignBiriAction(assignForm({ packagingAgentId: id }, "১০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/agent-biri?err=insufficient");
    expect(await prisma.biriAssignment.count()).toBe(0);
    expect(await balance()).toBe(0);
  });

  // Regression: the form has always posted `receivedMovementId`, and the
  // service has always stored it - but the action never read it, so the
  // "from received batch" picker silently did nothing (found 2026-12-23).
  it("books the hand-over against the chosen received batch", async () => {
    const id = await agentId();
    const receivedId = await seedBiri(100);

    await assignBiriAction(
      assignForm({ packagingAgentId: id, receivedMovementId: receivedId }, "৪০"),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/agent-biri?msg=assigned");
    const assignment = await prisma.biriAssignment.findFirstOrThrow({
      where: { packagingAgentId: id },
    });
    expect(assignment.receivedMovementId).toBe(receivedId);
  });

  it("refuses a received batch that is not a real biri inflow (err=not_found)", async () => {
    const id = await agentId();
    await seedBiri(100);

    await assignBiriAction(
      assignForm({ packagingAgentId: id, receivedMovementId: "ghost-batch" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/agent-biri?err=not_found");
    expect(await prisma.biriAssignment.count()).toBe(0);
    expect(await balance()).toBe(100); // nothing handed over
  });

  it("maps a missing packaging agent to err=empty and an unknown one to err=not_found", async () => {
    await assignBiriAction(assignForm({ packagingAgentId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=empty");

    await assignBiriAction(assignForm({ packagingAgentId: "ghost" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=not_found");
  });
});
