import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

/**
 * Packaging agents (stock split 2026-12-17): the people finished biri is
 * ASSIGNED to for packing. Deliberately a separate list from the field
 * `Agent` model - a packaging agent never produces biri and never settles.
 *
 * Soft delete (deletedAt): assignments and receipts keep referencing the
 * row forever, so the record itself can never disappear.
 */

export class PackagingAgentError extends Error {
  constructor(public code: "dup" | "missing" | "bad_input", message?: string) {
    super(message ?? code);
    this.name = "PackagingAgentError";
  }
}

export async function createPackagingAgent(input: {
  code: string;
  name: string;
  phone?: string | null;
  actorId: string;
}): Promise<{ id: string }> {
  const code = input.code.trim();
  const name = input.name.trim();
  if (!code || !name) throw new PackagingAgentError("bad_input");

  const existing = await prisma.packagingAgent.findFirst({
    where: { code, deletedAt: null },
    select: { id: true },
  });
  if (existing) throw new PackagingAgentError("dup");

  const agent = await prisma.packagingAgent.create({
    data: { code, name, phone: input.phone?.trim() || null },
    select: { id: true },
  });

  await recordAudit({
    accountId: input.actorId,
    action: "packaging_agent_created",
    entity: "packaging_agent",
    entityId: agent.id,
    after: { code, name },
  });
  return { id: agent.id };
}

export async function listPackagingAgentsAll() {
  return prisma.packagingAgent.findMany({
    where: { deletedAt: null },
    orderBy: { code: "asc" },
    select: {
      id: true,
      code: true,
      name: true,
      phone: true,
      isActive: true,
      _count: { select: { assignments: true, receipts: true } },
    },
  });
}

export async function setPackagingAgentActive(
  id: string,
  isActive: boolean,
  actorId: string,
): Promise<void> {
  const agent = await prisma.packagingAgent.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, code: true, isActive: true },
  });
  if (!agent) throw new PackagingAgentError("missing");

  await prisma.packagingAgent.update({ where: { id }, data: { isActive } });
  await recordAudit({
    accountId: actorId,
    action: "packaging_agent_updated",
    entity: "packaging_agent",
    entityId: id,
    before: { isActive: agent.isActive },
    after: { isActive },
  });
}
