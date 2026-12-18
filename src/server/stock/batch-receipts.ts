import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement } from "./movements";
import { completeAssignment, type PrismaTx } from "./assignments";

/**
 * Batch receipts (Stock → Packaged Product menu, stock split 2026-12-17).
 *
 * Menu 3 of the pipeline: the finished/ready packaged product arriving back
 * from a packaging agent in a batch. One receipt = one `from_packaging` IN
 * movement stamped refType="packaging_batch_receipt" / refId=<receipt id>.
 *
 * Linking an OPEN assignment fulfils it (open → completed) in the SAME
 * transaction, so the Agent Biri menu can never show an assignment as open
 * after its product has landed. Receipts may also stand alone (product
 * packed outside an assignment).
 */

export class BatchReceiptError extends Error {
  constructor(
    public code: "bad_date" | "bad_qty" | "missing" | "not_open",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "BatchReceiptError";
  }
}

const QTY = (v: number) => Math.round(v * 1000) / 1000;

async function uomOf(stockItemId: string): Promise<string> {
  const item = await prisma.stockItem.findUnique({
    where: { id: stockItemId },
    select: { uomId: true },
  });
  if (!item) throw new BatchReceiptError("missing");
  return item.uomId;
}

export type CreateBatchReceiptInput = {
  entryDateIso: string;
  batchNo?: string | null;
  packagingAgentId?: string | null;
  assignmentId?: string | null;
  stockItemId: string;
  warehouseId: string;
  qty: number;
  note?: string | null;
  enteredById: string;
};

export async function createBatchReceipt(
  input: CreateBatchReceiptInput,
): Promise<{ receiptId: string; movementId: string }> {
  const entryDate = new Date(input.entryDateIso);
  if (Number.isNaN(entryDate.getTime())) throw new BatchReceiptError("bad_date");
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new BatchReceiptError("bad_qty");

  let assignment: { id: string; status: string; packagingAgentId: string } | null = null;
  if (input.assignmentId) {
    assignment = await prisma.biriAssignment.findUnique({
      where: { id: input.assignmentId },
      select: { id: true, status: true, packagingAgentId: true },
    });
    if (!assignment) throw new BatchReceiptError("missing");
    if (assignment.status !== "open") throw new BatchReceiptError("not_open");
  }
  // An unknown agent id would otherwise reach Prisma as an FK violation (500).
  if (input.packagingAgentId) {
    const agent = await prisma.packagingAgent.findFirst({
      where: { id: input.packagingAgentId, deletedAt: null },
      select: { id: true },
    });
    if (!agent) throw new BatchReceiptError("missing");
  }

  const prepared = await prepareMovement({
    kind: "from_packaging",
    stockItemId: input.stockItemId,
    warehouseId: input.warehouseId,
    lines: [{ uomId: await uomOf(input.stockItemId), qty: QTY(input.qty) }],
    note: input.note ?? null,
    occurredAt: entryDate,
    enteredById: input.enteredById,
    refType: "packaging_batch_receipt",
  });

  const result = await prisma.$transaction(async (tx: PrismaTx) => {
    const receipt = await tx.packagingBatchReceipt.create({
      data: {
        entryDate,
        batchNo: input.batchNo ?? null,
        packagingAgentId: input.packagingAgentId ?? assignment?.packagingAgentId ?? null,
        assignmentId: assignment?.id ?? null,
        stockItemId: prepared.itemId,
        warehouseId: prepared.warehouseId,
        quantity: prepared.qty,
        note: input.note ?? null,
        enteredById: input.enteredById,
      },
      select: { id: true },
    });
    const applied = await applyMovement(tx, { ...prepared, refId: receipt.id });
    if (assignment) await completeAssignment(tx, assignment.id);
    return { receiptId: receipt.id, movementId: applied.movementId };
  });

  await recordAudit({
    accountId: input.enteredById,
    action: "packaging_batch_received",
    entity: "packaging_batch_receipt",
    entityId: result.receiptId,
    after: {
      batchNo: input.batchNo ?? null,
      item: prepared.itemCode,
      qty: prepared.qty,
      assignment: assignment?.id ?? null,
    },
  });
  return result;
}

export type BatchReceiptRow = Awaited<ReturnType<typeof listBatchReceipts>>[number];

export async function listBatchReceipts(take = 50, skip = 0) {
  return prisma.packagingBatchReceipt.findMany({
    orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
    take,
    skip,
    include: {
      packagingAgent: { select: { code: true, name: true } },
      assignment: { select: { id: true, status: true } },
      stockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
      enteredBy: { select: { name: true } },
    },
  });
}

export async function countBatchReceipts(): Promise<number> {
  return prisma.packagingBatchReceipt.count();
}

/** What one receipt moved, straight from the ledger (the packaging page's
 *  "stock move" column moved here). */
export async function listReceiptMovements(receiptIds: string[]) {
  if (receiptIds.length === 0) return [];
  return prisma.stockMovement.findMany({
    where: { refType: "packaging_batch_receipt", refId: { in: receiptIds } },
    select: {
      refId: true,
      kind: true,
      quantity: true,
      stockItem: { select: { code: true } },
    },
  });
}
