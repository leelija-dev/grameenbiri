import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

/**
 * Agents (external parties, no login): catalog + CRUD. The flows that act on
 * an agent live beside it - settlement.ts (হিসাব / DUE). Material out/in is
 * posted by the agent page's Movements section (register record movements).
 *
 * Rehomed from `server/registers/agents.ts`: the agent list is no longer a
 * register concern, it is the app's primary workspace.
 */

export class AgentError extends Error {
  constructor(public code: "missing" | "duplicate" | "bad_rate") {
    super(code);
    this.name = "AgentError";
  }
}

export async function listAgents() {
  return prisma.agent.findMany({
    where: { deletedAt: null },
    orderBy: { code: "asc" },
    include: { materials: { include: { stockItem: { select: { id: true, code: true, nameEn: true } } } } },
  });
}

export async function getAgent(id: string) {
  const agent = await prisma.agent.findFirst({
    where: { id, deletedAt: null },
    include: { materials: { include: { stockItem: { select: { id: true, code: true, nameEn: true, consumptionPerPic: true } } } } },
  });
  if (!agent) throw new AgentError("missing");
  return agent;
}

export async function createAgent(
  input: {
    code: string;
    name: string;
    phone?: string | null;
    address?: string | null;
    payPerBiri: number;
    materialIds: string[];
  },
  actorId: string,
) {
  if (input.payPerBiri < 0) throw new AgentError("bad_rate");
  const existing = await prisma.agent.findUnique({ where: { code: input.code } });
  if (existing) throw new AgentError("duplicate");

  const agent = await prisma.agent.create({
    data: {
      code: input.code,
      name: input.name,
      phone: input.phone ?? null,
      address: input.address ?? null,
      payPerBiri: input.payPerBiri,
      materials: { create: input.materialIds.map((stockItemId) => ({ stockItemId })) },
    },
  });
  await recordAudit({
    accountId: actorId,
    action: "agent_created",
    entity: "agent",
    entityId: agent.id,
    after: { code: input.code, name: input.name, payPerBiri: input.payPerBiri, materialIds: input.materialIds },
  });
  return agent;
}

/**
 * Edit an agent's basic data - exactly the scalars the create form collects
 * MINUS the code and the material list: `code` is the handle other records
 * quote (and is unique), `materials` was decided at creation.
 */
export async function updateAgent(
  input: {
    id: string;
    name: string;
    phone?: string | null;
    address?: string | null;
    payPerBiri: number;
  },
  actorId: string,
) {
  if (input.payPerBiri < 0) throw new AgentError("bad_rate");
  const before = await prisma.agent.findFirst({
    where: { id: input.id, deletedAt: null },
    select: { id: true, code: true, name: true, phone: true, address: true, payPerBiri: true },
  });
  if (!before) throw new AgentError("missing");

  const agent = await prisma.agent.update({
    where: { id: input.id },
    data: {
      name: input.name,
      phone: input.phone ?? null,
      address: input.address ?? null,
      payPerBiri: input.payPerBiri,
    },
  });
  await recordAudit({
    accountId: actorId,
    action: "agent_updated",
    entity: "agent",
    entityId: agent.id,
    before: { ...before, payPerBiri: Number(before.payPerBiri) },
    after: { name: input.name, phone: input.phone ?? null, address: input.address ?? null, payPerBiri: input.payPerBiri },
  });
  return agent;
}
