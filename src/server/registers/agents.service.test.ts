import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { AgentError, createAgent, getAgent, listAgents } from "@/server/registers/agents";

import { FIX, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for the agent directory (PLAN §5.4) - the external parties
 * registers and settlements hang off. Soft delete only: an agent referenced by
 * historical records must never disappear from the audit trail.
 */

const PREFIX = "SVC-AG-NEW-";

beforeAll(seedFixtures);

beforeEach(async () => {
  // Agents created here hold no records, so they can be cleared - but their
  // materials must go first (FK).
  const rows = await prisma.agent.findMany({
    where: { code: { startsWith: PREFIX } },
    select: { id: true },
  });
  const ids = rows.map((r) => r.id);
  if (ids.length > 0) {
    await prisma.agentMaterial.deleteMany({ where: { agentId: { in: ids } } });
    await prisma.agent.deleteMany({ where: { id: { in: ids } } });
  }
});

const agentInput = (code: string, overrides: Record<string, unknown> = {}) => ({
  code,
  name: "New Agent",
  payPerBiri: 0.25,
  materialIds: [FIX.itemId],
  ...overrides,
});

describe("listAgents", () => {
  it("returns live agents with their materials", async () => {
    const created = await createAgent(agentInput(`${PREFIX}1`), FIX.userId);

    const agents = await listAgents();
    const mine = agents.find((a) => a.id === created.id);

    expect(mine).toBeDefined();
    expect(mine!.materials).toHaveLength(1);
    expect(mine!.materials[0].stockItem.code).toBe(FIX.itemCode);
    // Fixture agents are always present.
    expect(agents.map((a) => a.id)).toContain(FIX.agentId);
  });

  it("hides soft-deleted agents", async () => {
    const created = await createAgent(agentInput(`${PREFIX}2`), FIX.userId);
    await prisma.agent.update({
      where: { id: created.id },
      data: { deletedAt: new Date() },
    });

    const agents = await listAgents();
    expect(agents.map((a) => a.id)).not.toContain(created.id);
  });

  it("orders by code", async () => {
    await createAgent(agentInput(`${PREFIX}b`), FIX.userId);
    await createAgent(agentInput(`${PREFIX}a`), FIX.userId);

    const codes = (await listAgents()).map((a) => a.code);
    const ours = codes.filter((c) => c.startsWith(PREFIX));
    expect(ours).toEqual([...ours].sort());
  });
});

describe("getAgent", () => {
  it("returns the agent with materials joined", async () => {
    const created = await createAgent(agentInput(`${PREFIX}3`), FIX.userId);
    const agent = await getAgent(created.id);

    expect(agent.code).toBe(`${PREFIX}3`);
    expect(agent.materials).toHaveLength(1);
    expect(agent.materials[0].stockItem.consumptionPerPic).not.toBeNull();
  });

  it("rejects an unknown id", async () => {
    await expect(getAgent("ghost")).rejects.toBeInstanceOf(AgentError);
    await expect(getAgent("ghost")).rejects.toMatchObject({ code: "missing" });
  });

  it("rejects a soft-deleted agent", async () => {
    const created = await createAgent(agentInput(`${PREFIX}4`), FIX.userId);
    await prisma.agent.update({ where: { id: created.id }, data: { deletedAt: new Date() } });
    await expect(getAgent(created.id)).rejects.toMatchObject({ code: "missing" });
  });
});

describe("createAgent", () => {
  it("rejects a negative pay rate", async () => {
    await expect(
      createAgent(agentInput(`${PREFIX}5`, { payPerBiri: -0.1 }), FIX.userId),
    ).rejects.toMatchObject({ code: "bad_rate" });
  });

  it("allows a zero pay rate", async () => {
    const agent = await createAgent(agentInput(`${PREFIX}6`, { payPerBiri: 0 }), FIX.userId);
    expect(Number(agent.payPerBiri)).toBe(0);
  });

  it("rejects a duplicate code", async () => {
    await createAgent(agentInput(`${PREFIX}7`), FIX.userId);
    await expect(createAgent(agentInput(`${PREFIX}7`), FIX.userId)).rejects.toMatchObject({
      code: "duplicate",
    });
  });

  it("stores phone/address and material links", async () => {
    const agent = await createAgent(
      agentInput(`${PREFIX}8`, { phone: "01700000000", address: "রাজশাহী" }),
      FIX.userId,
    );
    expect(agent.phone).toBe("01700000000");
    expect(agent.address).toBe("রাজশাহী");

    const materials = await prisma.agentMaterial.findMany({ where: { agentId: agent.id } });
    expect(materials).toHaveLength(1);
    expect(materials[0].stockItemId).toBe(FIX.itemId);
  });

  it("creates an agent with no materials", async () => {
    const agent = await createAgent(agentInput(`${PREFIX}9`, { materialIds: [] }), FIX.userId);
    expect((await prisma.agentMaterial.count({ where: { agentId: agent.id } }))).toBe(0);
  });

  it("writes an audit row", async () => {
    const agent = await createAgent(agentInput(`${PREFIX}a`), FIX.userId);
    const audit = await prisma.auditLog.findFirst({
      where: { action: "agent_created", entityId: agent.id },
    });
    expect(audit?.after).toMatchObject({ code: `${PREFIX}a`, payPerBiri: 0.25 });
    expect(audit?.accountId).toBe(FIX.userId);
  });
});
