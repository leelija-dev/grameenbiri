import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, resetBalances, seedFixtures } from "@test/service-fixtures";

import {
  assignBiriAction,
  createPackagingAgentAction,
  receiveBiriAction,
} from "./actions";

/**
 * Stock → Agent Biri action tests (stock split 2026-12-17).
 *
 * Two movements live here: `biri_received` (IN) and `to_packaging` (OUT).
 * The permission gate is stock.assign for both, agent.manage for creating
 * a packaging agent - and neither is granted to a role-less probe user.
 */

const PK_AGENT = "SVC-PK-ACT";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
  await prisma.packagingBatchReceipt.deleteMany({});
  await prisma.biriAssignment.deleteMany({});
  await prisma.packagingAgent.deleteMany({ where: { code: { startsWith: "SVC-" } } });
});

function receiveForm(overrides: Record<string, string> = {}, qty = "৭"): FormData {
  return form({
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    qty,
    agentName: "AG-01",
    occurredAt: "2026-12-01",
    note: "",
    ...overrides,
  });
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

describe("receiveBiriAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(receiveBiriAction(receiveForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without stock.assign", async () => {
    const before = await prisma.stockMovement.count({ where: { kind: "biri_received" } });
    actAs("no-such-user");
    await expect(receiveBiriAction(receiveForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.stockMovement.count({ where: { kind: "biri_received" } })).toBe(before);
  });

  it("accepts BENGALI digits and posts the IN movement", async () => {
    await receiveBiriAction(receiveForm({}, "৭০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/agent-biri?msg=received");
    expect(await balance()).toBe(70);

    const row = await prisma.stockMovement.findFirstOrThrow({
      where: { kind: "biri_received", stockItemId: FIX.itemId },
      orderBy: { createdAt: "desc" },
    });
    expect(Number(row.quantity)).toBe(70);
    expect(row.note).toContain("AG-01");
  });

  it("maps a bad date to err=date and an empty form to err=empty", async () => {
    await receiveBiriAction(receiveForm({ occurredAt: "nonsense" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=date");

    await receiveBiriAction(receiveForm({ stockItemId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=empty");
  });

  it("maps a zero qty to err=bad_qty without touching stock", async () => {
    await receiveBiriAction(receiveForm({}, "0")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=bad_qty");
    expect(await balance()).toBe(0);
  });
});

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
    await receiveBiriAction(receiveForm({}, "১০০")).catch(() => undefined);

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

  it("maps a missing packaging agent to err=empty and an unknown one to err=not_found", async () => {
    await assignBiriAction(assignForm({ packagingAgentId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=empty");

    await assignBiriAction(assignForm({ packagingAgentId: "ghost" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/agent-biri?err=not_found");
  });
});

describe("createPackagingAgentAction", () => {
  it("refuses a user without agent.manage", async () => {
    actAs("no-such-user");
    await expect(
      createPackagingAgentAction(form({ code: "X", name: "Y", phone: "", returnTo: "" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
    expect(await prisma.packagingAgent.count()).toBe(0);
  });

  it("creates the agent and returns to the menu that asked", async () => {
    await createPackagingAgentAction(
      form({ code: PK_AGENT, name: "Pack", phone: "017", returnTo: "/stock/packaged" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/packaged?msg=agentCreated");
    const row = await prisma.packagingAgent.findFirstOrThrow({ where: { code: PK_AGENT } });
    expect(row.name).toBe("Pack");
    expect(row.phone).toBe("017");
  });

  it("maps a duplicate code to err=dup", async () => {
    await agentId();
    await createPackagingAgentAction(
      form({ code: PK_AGENT, name: "Again", phone: "", returnTo: "/stock/agent-biri" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/agent-biri?err=dup");
    expect(await prisma.packagingAgent.count()).toBe(1);
  });

  it("never follows an arbitrary returnTo (stock paths only)", async () => {
    await createPackagingAgentAction(
      form({ code: "SVC-PK-EVIL", name: "X", phone: "", returnTo: "https://evil.example" }),
    ).catch(() => undefined);

    // Anything other than the packaged menu falls back to the Agent Biri home.
    expect(lastRedirect()).toBe("/stock/agent-biri?msg=agentCreated");
  });
});
