import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement, StockError, type PreparedMovement } from "./movements";

/**
 * Biri assignments (Stock → Agent Biri menu, stock split 2026-12-17).
 *
 * The pipeline each menu owns:
 *
 *   daily entries        → biri_received   IN   (the agent statement's sheet
 *                                                posts them - registers/records)
 *   createBiriAssignment → to_packaging    OUT  (biri leaves for the packaging
 *                                                agent)
 *
 * The assignment is the record of WHO has the biri. It was opened by
 * `to_packaging` and closed by the Packaged Product menu's batch receipt -
 * but that receipt tab is GONE (client request 2026-12-21), so a row now
 * stays `open` and simply records the hand-over. The OUT movement is stamped
 * refType="biri_assignment" / refId=<assignment id> at INSERT time
 * (StockMovement is append-only - the refId is set before applyMovement).
 */

export class AssignmentError extends Error {
  constructor(
    public code: "bad_qty" | "missing" | "bad_item" | "not_open",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "AssignmentError";
  }
}

const QTY = (v: number) => Math.round(v * 1000) / 1000;

async function uomOf(stockItemId: string): Promise<string> {
  const item = await prisma.stockItem.findUnique({
    where: { id: stockItemId },
    select: { uomId: true },
  });
  if (!item) throw new AssignmentError("bad_item");
  return item.uomId;
}

/**
 * Menu 2: hand received biri to a packaging agent → warehouse OUT.
 * The assignment row is created FIRST (inside the transaction) so the
 * movement can carry refId at INSERT time.
 */
export async function createBiriAssignment(input: {
  packagingAgentId: string;
  stockItemId: string;
  warehouseId: string;
  qty: number;
  receivedMovementId?: string | null;
  note?: string | null;
  enteredById: string;
}): Promise<{ assignmentId: string; movementId: string }> {
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new AssignmentError("bad_qty");

  const agent = await prisma.packagingAgent.findFirst({
    where: { id: input.packagingAgentId, deletedAt: null, isActive: true },
    select: { id: true, code: true },
  });
  if (!agent) throw new AssignmentError("missing");

  const prepared: PreparedMovement = await prepareMovement({
    kind: "to_packaging",
    stockItemId: input.stockItemId,
    warehouseId: input.warehouseId,
    lines: [{ uomId: await uomOf(input.stockItemId), qty: QTY(input.qty) }],
    note: input.note ?? `packaging: ${agent.code}`,
    enteredById: input.enteredById,
    refType: "biri_assignment",
  });

  const result = await prisma.$transaction(async (tx) => {
    const assignment = await tx.biriAssignment.create({
      data: {
        packagingAgentId: agent.id,
        stockItemId: prepared.itemId,
        warehouseId: prepared.warehouseId,
        quantity: prepared.qty,
        receivedMovementId: input.receivedMovementId ?? null,
        note: input.note ?? null,
        enteredById: input.enteredById,
      },
      select: { id: true },
    });
    // refId at INSERT time - append-only rows are never patched afterwards.
    const applied = await applyMovement(tx, { ...prepared, refId: assignment.id });
    await tx.biriAssignment.update({
      where: { id: assignment.id },
      data: { movementId: applied.movementId },
    });
    return { assignmentId: assignment.id, movementId: applied.movementId };
  });

  await recordAudit({
    accountId: input.enteredById,
    action: "biri_assigned",
    entity: "biri_assignment",
    entityId: result.assignmentId,
    after: { agent: agent.code, item: prepared.itemCode, qty: prepared.qty },
  });
  return result;
}

export type AssignmentRow = {
  id: string;
  quantity: number;
  status: string;
  assignedAt: Date;
  completedAt: Date | null;
  note: string | null;
  packagingAgent: { code: string; name: string };
  stockItem: { code: string; nameEn: string; uom: { code: string } };
  warehouse: { code: string };
  enteredBy: { name: string } | null;
};

export type AssignmentFilters = {
  /** assignedAt >= from (inclusive). */
  from?: Date;
  /** assignedAt <= to (inclusive; end of day when the caller extends it). */
  to?: Date;
  packagingAgentId?: string;
  status?: "open" | "completed";
  /** Free text over the note, the item, or the packaging agent. */
  q?: string;
};

function whereFor(f: AssignmentFilters) {
  return {
    ...(f.packagingAgentId ? { packagingAgentId: f.packagingAgentId } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.from || f.to
      ? {
          assignedAt: {
            ...(f.from ? { gte: f.from } : {}),
            ...(f.to ? { lte: f.to } : {}),
          },
        }
      : {}),
    ...(f.q
      ? {
          OR: [
            { note: { contains: f.q } },
            {
              stockItem: {
                OR: [{ code: { contains: f.q } }, { nameEn: { contains: f.q } }],
              },
            },
            {
              packagingAgent: {
                OR: [{ code: { contains: f.q } }, { name: { contains: f.q } }],
              },
            },
          ],
        }
      : {}),
  };
}

export async function listAssignments(take = 50, skip = 0, filters: AssignmentFilters = {}) {
  return prisma.biriAssignment.findMany({
    where: whereFor(filters),
    orderBy: { assignedAt: "desc" },
    take,
    skip,
    include: {
      packagingAgent: { select: { code: true, name: true } },
      stockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
      enteredBy: { select: { name: true } },
    },
  });
}

/** Row count matching listAssignments' filters (pagination). */
export async function countAssignments(filters: AssignmentFilters = {}): Promise<number> {
  return prisma.biriAssignment.count({ where: whereFor(filters) });
}

export async function listPackagingAgents() {
  return prisma.packagingAgent.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, phone: true },
  });
}

export { StockError };
