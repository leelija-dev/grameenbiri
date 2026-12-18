import type { Prisma } from "@/generated/prisma/client";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { applyMovement, prepareMovement, type PreparedMovement } from "./movements";

/**
 * Purchase receipts (Stock → Raw Material menu, stock split 2026-12-17).
 *
 * A receipt is a HEADER only: supplier, date, note, optional money total and
 * the scanned image. Every quantity line is a `purchase` StockMovement
 * stamped refType="purchase_receipt" / refId=<receipt id> - the same join
 * the packaging page already uses - so the append-only ledger stays the
 * single source of quantity truth and there is no second qty store to drift.
 *
 * One transaction covers the receipt row + every line: a line that cannot be
 * applied (bad item, inactive warehouse) rolls the whole receipt back.
 */

export class PurchaseError extends Error {
  constructor(
    public code: "bad_date" | "bad_qty" | "bad_item" | "empty" | "missing" | "bad_image",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "PurchaseError";
  }
}

/** Mirror of StockError's codes the action layer maps to i18n keys. */
export { StockError } from "./movements";

export type PurchaseLineInput = {
  stockItemId: string;
  warehouseId: string;
  /** Mixed-UoM lines, summed to the item's base UoM by prepareMovement. */
  lines: { uomId: string; qty: number }[];
};

export type CreatePurchaseInput = {
  supplier?: string | null;
  receiptDateIso: string;
  note?: string | null;
  totalAmount?: number | null;
  imageBytes?: Buffer | null;
  imageMime?: string | null;
  items: PurchaseLineInput[];
  enteredById: string;
};

/** Allow-list: only real photos/screenshots, never an executable payload. */
const IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
/** Same order of magnitude as the report byte store; keeps a dump sane. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function validateImage(
  bytes: Buffer | null | undefined,
  mime: string | null | undefined,
): { bytes: Uint8Array<ArrayBuffer> | null; mime: string | null } {
  if (!bytes || bytes.length === 0) return { bytes: null, mime: null };
  if (!mime || !IMAGE_MIME.has(mime)) throw new PurchaseError("bad_image");
  if (bytes.length > MAX_IMAGE_BYTES) throw new PurchaseError("bad_image");
  // Prisma's Bytes field wants a Uint8Array backed by a plain ArrayBuffer;
  // Buffer's ArrayBufferLike (SharedArrayBuffer-capable) is not assignable.
  // Copying into a fresh typed array gives exactly that.
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return { bytes: copy, mime };
}

export async function createPurchaseReceipt(input: CreatePurchaseInput): Promise<{ receiptId: string }> {
  const receiptDate = new Date(input.receiptDateIso);
  if (Number.isNaN(receiptDate.getTime())) throw new PurchaseError("bad_date");
  if (input.items.length === 0) throw new PurchaseError("empty");
  if (input.totalAmount != null && (!Number.isFinite(input.totalAmount) || input.totalAmount < 0)) {
    throw new PurchaseError("bad_qty");
  }
  const image = validateImage(input.imageBytes, input.imageMime);

  // Prepare EVERY line before the transaction (reads take no locks), so a
  // bad line fails before any row exists.
  const prepared: PreparedMovement[] = [];
  for (const line of input.items) {
    if (line.lines.length === 0) throw new PurchaseError("empty");
    try {
      prepared.push(
        await prepareMovement({
          kind: "purchase",
          stockItemId: line.stockItemId,
          warehouseId: line.warehouseId,
          lines: line.lines,
          enteredById: input.enteredById,
          note: input.note ?? null,
          occurredAt: receiptDate,
          refType: "purchase_receipt",
        }),
      );
    } catch (e) {
      // StockError codes surface unchanged; anything else is a real bug.
      throw e;
    }
  }

  const receiptId = await prisma.$transaction(async (tx) => {
    const receipt = await tx.purchaseReceipt.create({
      data: {
        supplier: input.supplier ?? null,
        receiptDate,
        note: input.note ?? null,
        imageBytes: image.bytes ?? undefined,
        imageMime: image.mime ?? undefined,
        totalAmount: input.totalAmount ?? null,
        enteredById: input.enteredById,
      },
      select: { id: true },
    });

    for (const p of prepared) {
      await applyMovement(tx, { ...p, refId: receipt.id });
    }
    return receipt.id;
  });

  await recordAudit({
    accountId: input.enteredById,
    action: "purchase_receipt_created",
    entity: "purchase_receipt",
    entityId: receiptId,
    after: {
      supplier: input.supplier ?? null,
      date: input.receiptDateIso,
      lines: prepared.map((p) => ({ item: p.itemCode, qty: p.qty })),
      hasImage: image.bytes != null,
    },
  });
  return { receiptId };
}

export type PurchaseReceiptRow = {
  id: string;
  supplier: string | null;
  receiptDate: Date;
  note: string | null;
  imageMime: string | null;
  totalAmount: Prisma.Decimal | null;
  createdAt: Date;
  enteredBy: { name: string } | null;
};

export async function listPurchaseReceipts(take = 50, skip = 0) {
  return prisma.purchaseReceipt.findMany({
    orderBy: [{ receiptDate: "desc" }, { createdAt: "desc" }],
    take,
    skip,
    // imageBytes deliberately NOT selected: the list never renders it.
    select: {
      id: true,
      supplier: true,
      receiptDate: true,
      note: true,
      imageMime: true,
      totalAmount: true,
      createdAt: true,
      enteredBy: { select: { name: true } },
    },
  });
}

export async function countPurchaseReceipts(): Promise<number> {
  return prisma.purchaseReceipt.count();
}

/** The lines of one receipt, straight from the ledger (refType/refId join). */
export async function listReceiptLines(receiptId: string) {
  return prisma.stockMovement.findMany({
    where: { refType: "purchase_receipt", refId: receiptId },
    orderBy: { occurredAt: "asc" },
    select: {
      id: true,
      quantity: true,
      original: true,
      stockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
    },
  });
}

/** Image bytes for one receipt, gated by the caller's permission check. */
export async function getReceiptImage(id: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const row = await prisma.purchaseReceipt.findUnique({
    where: { id },
    select: { imageBytes: true, imageMime: true },
  });
  if (!row?.imageBytes || !row.imageMime) return null;
  return { bytes: Buffer.from(row.imageBytes), mime: row.imageMime };
}
