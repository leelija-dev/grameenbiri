import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement, StockError, type PreparedMovement } from "./movements";

/**
 * Biri assignments (Stock → Agent Biri menu, stock split 2026-12-17).
 *
 * The pipeline each menu owns:
 *
 *   receiveBiriFromAgent  → biri_received   IN   (biri lands in the warehouse)
 *   createBiriAssignment  → to_packaging    OUT  (biri leaves for the packaging agent)
 *   PackagingBatchReceipt → from_packaging  IN   (packaged product comes back)
 *
 * The assignment is the record of WHO has the biri: status open → completed
 * when a batch receipt references it. The OUT movement is stamped
 * refType="biri_assignment" / refId=<assignment id> at INSERT time
 * (StockMovement is append-only - the refId is set before applyMovement).
 */

export class AssignmentError extends Error {
  constructor(
    public code: "bad_qty" | "missing" | "bad_item" | "not_open" | "bad_date",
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

/** Menu 2 step 1: finished biri handed back by a field agent → warehouse IN. */
export async function receiveBiriFromAgent(input: {
  stockItemId: string;
  warehouseId: string;
  qty: number;
  agentName?: string | null;
  note?: string | null;
  occurredAtIso?: string | null;
  enteredById: string;
}): Promise<{ movementId: string }> {
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new AssignmentError("bad_qty");
  const occurredAt = input.occurredAtIso ? new Date(input.occurredAtIso) : new Date();
  if (Number.isNaN(occurredAt.getTime())) throw new AssignmentError("bad_date");

  const note = [input.agentName ? `agent: ${input.agentName}` : null, input.note ?? null]
    .filter(Boolean)
    .join(" · ");

  const prepared = await prepareMovement({
    kind: "biri_received",
    stockItemId: input.stockItemId,
    warehouseId: input.warehouseId,
    lines: [{ uomId: await uomOf(input.stockItemId), qty: input.qty }],
    note: note || null,
    occurredAt,
    enteredById: input.enteredById,
  });

  const result = await prisma.$transaction((tx) => applyMovement(tx, prepared));

  await recordAudit({
    accountId: input.enteredById,
    action: "biri_received",
    entity: "stock_movement",
    entityId: result.movementId,
    after: { item: prepared.itemCode, qty: input.qty, agent: input.agentName ?? null },
  });
  return { movementId: result.movementId };
}

/**
 * Menu 2 step 2: hand received biri to a packaging agent → warehouse OUT.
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

/** Mark an assignment completed (called by a batch receipt that fulfils it). */
export async function completeAssignment(tx: PrismaTx, assignmentId: string): Promise<void> {
  await tx.biriAssignment.updateMany({
    where: { id: assignmentId, status: "open" },
    data: { status: "completed", completedAt: new Date() },
  });
}

export type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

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

export async function listAssignments(take = 50, skip = 0) {
  return prisma.biriAssignment.findMany({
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

export async function countAssignments(): Promise<number> {
  return prisma.biriAssignment.count();
}

/** Open assignments of one item in one warehouse (what may still be handed over). */
export async function listOpenAssignments(packagingAgentId?: string) {
  return prisma.biriAssignment.findMany({
    where: {
      status: "open",
      ...(packagingAgentId ? { packagingAgentId } : {}),
    },
    orderBy: { assignedAt: "asc" },
    include: {
      packagingAgent: { select: { code: true, name: true } },
      stockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
    },
  });
}

export async function listPackagingAgents() {
  return prisma.packagingAgent.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, phone: true },
  });
}

export { StockError };
