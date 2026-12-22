import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

/**
 * Agents (external parties, no login): catalog + CRUD. Material out/in is
 * posted by the agent page's Movements section (register record movements),
 * and the cumulative "expected finished product" figure is computed in
 * expected.ts (the /agents column and the entry form's live readout both
 * read it).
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

/**
 * Next free sequential handle: `AG-001`, `AG-002`, ... (widens to 4 digits
 * past 999). Only `AG-<n>` codes take part in the sequence - hand-entered
 * legacy codes are ignored rather than parsed, so they can never collide
 * with a generated one. Pure, so tests pin it without a database.
 */
export function nextAgentCode(existingCodes: readonly string[]): string {
  let max = 0;
  for (const code of existingCodes) {
    const m = /^AG-(\d+)$/.exec(code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `AG-${String(max + 1).padStart(3, "0")}`;
}

/** Prisma's unique-constraint violation (the code column is `@unique`). */
function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";
}

export async function createAgent(
  input: {
    /**
     * Omitted by the app (the dialog no longer collects it): the handle is
     * generated as the next free `AG-###`. Tests/seeds may still pass one.
     */
    code?: string;
    name: string;
    phone?: string | null;
    address?: string | null;
    payPerBiri: number;
    /** Empty from the app (no assignment is collected any more); seeds/tests pass real ids. */
    materialIds: string[];
  },
  actorId: string,
) {
  if (input.payPerBiri < 0) throw new AgentError("bad_rate");
  const explicit = input.code?.trim() || null;

  // A generated code is derived from the CURRENT max, so two concurrent
  // creates can pick the same one: recompute and retry. An explicit code
  // keeps the old contract - checked up front, unique violation = duplicate.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (explicit) {
      const existing = await prisma.agent.findUnique({ where: { code: explicit } });
      if (existing) throw new AgentError("duplicate");
    }
    const code =
      explicit ??
      nextAgentCode((await prisma.agent.findMany({ select: { code: true } })).map((a) => a.code));

    try {
      const agent = await prisma.agent.create({
        data: {
          code,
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
        after: { code, name: input.name, payPerBiri: input.payPerBiri, materialIds: input.materialIds },
      });
      return agent;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      if (explicit) throw new AgentError("duplicate");
      // Lost the race for the generated code - loop for the next free one.
    }
  }
  throw new AgentError("duplicate");
}

/**
 * Edit an agent's basic data - exactly the scalars the create form collects
 * MINUS the code (it is the unique handle other records quote, so it is
 * generated once and never touched) and the material list (the app no
 * longer collects one; `createAgent` still accepts it for seeds/tests).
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
