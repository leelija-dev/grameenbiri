import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { isUniqueViolation, nextSequentialCode } from "@/server/codes";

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
  /**
   * Omitted by the app (the dialog no longer collects it): the handle is
   * generated as the next free `PA-###`. Tests/seeds may still pass one.
   */
  code?: string;
  name: string;
  phone?: string | null;
  actorId: string;
}): Promise<{ id: string }> {
  const name = input.name.trim();
  if (!name) throw new PackagingAgentError("bad_input");
  const explicit = input.code?.trim() || null;

  // An explicit code keeps the old contract - checked up front, unique
  // violation = dup. A generated one is derived from the CURRENT max, so two
  // concurrent creates can pick the same one: recompute and retry (the same
  // loop createAgent uses). Both scans read EVERY row: soft-deleted agents
  // keep their unique code forever.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (explicit) {
      const existing = await prisma.packagingAgent.findFirst({
        where: { code: explicit },
        select: { id: true },
      });
      if (existing) throw new PackagingAgentError("dup");
    }
    const code =
      explicit ??
      nextSequentialCode(
        (await prisma.packagingAgent.findMany({ select: { code: true } })).map((a) => a.code),
        "PA",
      );

    try {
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
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      if (explicit) throw new PackagingAgentError("dup");
      // Lost the race for the generated code - loop for the next free one.
    }
  }
  throw new PackagingAgentError("dup");
}

export type PackagingAgentAdminRow = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  /** Total assignments ever booked against this agent. */
  assignmentCount: number;
  /** Receipts that came back from this agent. */
  receiptCount: number;
  /** Assignments still open - the number that matters day to day. */
  openCount: number;
};

export type PackagingAgentAdminFilters = {
  /** Free text over code, name or phone. */
  q?: string;
  take?: number;
  skip?: number;
};

/**
 * The management page's list (/packaging-agents): every live row with its
 * workload - total assignments/receipts plus what is still OPEN - narrowed
 * by `q` and paged.
 */
export async function listPackagingAgentsAdmin(
  filter: PackagingAgentAdminFilters = {},
): Promise<{ rows: PackagingAgentAdminRow[]; total: number }> {
  const where = {
    deletedAt: null,
    ...(filter.q
      ? {
          OR: [
            { code: { contains: filter.q } },
            { name: { contains: filter.q } },
            { phone: { contains: filter.q } },
          ],
        }
      : {}),
  };

  const [rows, total, open] = await Promise.all([
    prisma.packagingAgent.findMany({
      where,
      orderBy: { code: "asc" },
      take: filter.take,
      skip: filter.skip,
      select: {
        id: true,
        code: true,
        name: true,
        phone: true,
        isActive: true,
        _count: { select: { assignments: true, receipts: true } },
      },
    }),
    prisma.packagingAgent.count({ where }),
    // ONE grouped query for the whole page's open workload. Counts only: a
    // quantity would sum across different items and mean nothing.
    prisma.biriAssignment.groupBy({
      by: ["packagingAgentId"],
      where: { status: "open" },
      _count: { _all: true },
    }),
  ]);

  const openBy = new Map(open.map((o) => [o.packagingAgentId, o._count._all]));
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      phone: r.phone,
      isActive: r.isActive,
      assignmentCount: r._count.assignments,
      receiptCount: r._count.receipts,
      openCount: openBy.get(r.id) ?? 0,
    })),
  };
}

/** Edit the two fields the dialog collects (code is the immutable handle). */
export async function updatePackagingAgent(input: {
  id: string;
  name: string;
  phone?: string | null;
  actorId: string;
}): Promise<void> {
  const agent = await prisma.packagingAgent.findFirst({
    where: { id: input.id, deletedAt: null },
    select: { id: true, code: true, name: true, phone: true },
  });
  if (!agent) throw new PackagingAgentError("missing");
  const name = input.name.trim();
  if (!name) throw new PackagingAgentError("bad_input");

  const phone = input.phone?.trim() || null;
  await prisma.packagingAgent.update({ where: { id: input.id }, data: { name, phone } });
  await recordAudit({
    accountId: input.actorId,
    action: "packaging_agent_updated",
    entity: "packaging_agent",
    entityId: input.id,
    before: { name: agent.name, phone: agent.phone },
    after: { name, phone },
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
