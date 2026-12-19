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
    public code: "bad_date" | "bad_qty" | "bad_item" | "empty" | "missing" | "bad_image" | "too_much",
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
  /** Money for this line as entered (qty x unit price). Optional: qty-only
   *  receipts stay valid, but only priced lines feed the payment history. */
  lineAmount?: number | null;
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
  for (const line of input.items) {
    if (line.lineAmount != null && (!Number.isFinite(line.lineAmount) || line.lineAmount < 0)) {
      throw new PurchaseError("bad_qty");
    }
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
          lineAmount: line.lineAmount ?? null,
        }),
      );
    } catch (e) {
      // StockError codes surface unchanged; anything else is a real bug.
      throw e;
    }
  }

  // Header money: what the form sent, else the sum of the priced lines - so a
  // receipt whose lines carry amounts gets a total (and a payment-history row)
  // without the user retyping it. No priced lines + no header = qty-only.
  const lineSum = input.items.reduce((s, l) => s + (l.lineAmount ?? 0), 0);
  const headerTotal = input.totalAmount ?? (lineSum > 0 ? lineSum : null);

  const receiptId = await prisma.$transaction(async (tx) => {
    const receipt = await tx.purchaseReceipt.create({
      data: {
        supplier: input.supplier ?? null,
        receiptDate,
        note: input.note ?? null,
        imageBytes: image.bytes ?? undefined,
        imageMime: image.mime ?? undefined,
        totalAmount: headerTotal,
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
      total: headerTotal,
      lines: prepared.map((p) => ({ item: p.itemCode, qty: p.qty, amount: p.lineAmount ?? null })),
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
      lineAmount: true,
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

/** Decimal(18,3) storage precision - keeps sums from drifting on float noise. */
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The UoM a receipt line was bought in (prefill for the return form). */
function purchasedUomId(original: Prisma.JsonValue, fallback: string): string {
  if (Array.isArray(original) && original.length > 0) {
    const first = original[0] as { uomId?: unknown };
    if (typeof first?.uomId === "string") return first.uomId;
  }
  return fallback;
}

export type ReceiptLineState = {
  stockItemId: string;
  warehouseId: string;
  itemCode: string;
  itemNameEn: string;
  /** Base UoM of the item - what quantities below are expressed in. */
  uomId: string;
  uomCode: string;
  warehouseCode: string;
  purchased: number;
  returned: number;
  /** purchased - returned, in the item's base UoM. */
  remaining: number;
  /** UoM the line was bought in (kept for display/traceability). */
  purchaseUomId: string;
};

/**
 * Per line state of one receipt for the return panel: what was bought,
 * what has already been returned, what is still returnable. Derived purely
 * from the ledger (purchase vs purchase_return rows on the same refId), so
 * there is no second store to drift.
 */
export async function listReceiptReturnState(receiptId: string): Promise<ReceiptLineState[]> {
  const rows = await prisma.stockMovement.findMany({
    where: { refId: receiptId, refType: { in: ["purchase_receipt", "purchase_return"] } },
    select: {
      kind: true,
      stockItemId: true,
      warehouseId: true,
      quantity: true,
      original: true,
      stockItem: { select: { code: true, nameEn: true, uomId: true, uom: { select: { code: true } } } },
      warehouse: { select: { code: true } },
    },
  });

  const map = new Map<string, ReceiptLineState>();
  for (const r of rows) {
    const key = `${r.stockItemId}>${r.warehouseId}`;
    let s = map.get(key);
    if (!s) {
      s = {
        stockItemId: r.stockItemId,
        warehouseId: r.warehouseId,
        itemCode: r.stockItem.code,
        itemNameEn: r.stockItem.nameEn,
        uomId: r.stockItem.uomId,
        uomCode: r.stockItem.uom.code,
        warehouseCode: r.warehouse.code,
        purchased: 0,
        returned: 0,
        remaining: 0,
        purchaseUomId: r.stockItem.uomId,
      };
      map.set(key, s);
    }
    if (r.kind === "purchase") {
      s.purchased = round3(s.purchased + Number(r.quantity));
      s.purchaseUomId = purchasedUomId(r.original, r.stockItem.uomId);
    } else {
      s.returned = round3(s.returned + Number(r.quantity));
    }
  }
  const states = [...map.values()];
  for (const s of states) s.remaining = round3(s.purchased - s.returned);
  return states.sort((a, b) => a.itemCode.localeCompare(b.itemCode));
}

export type ReturnLineInput = { stockItemId: string; warehouseId: string; uomId: string; qty: number };

export type ReturnPurchaseInput = {
  receiptId: string;
  /** One return line per receipt line; qty 0 means "not returned". */
  lines: ReturnLineInput[];
  note?: string | null;
  enteredById: string;
  occurredAt?: Date;
};

/**
 * Return purchased lines back to the supplier: one `purchase_return`
 * StockMovement (direction out) per line, all stamped refType=
 * "purchase_return" / refId=<receipt id> so a receipt's net state stays
 * derivable from the ledger alone. Over-returns are rejected against
 * purchased - already-returned BEFORE the transaction.
 */
export async function returnPurchaseLines(input: ReturnPurchaseInput): Promise<{ movementIds: string[] }> {
  const receipt = await prisma.purchaseReceipt.findUnique({
    where: { id: input.receiptId },
    select: { id: true },
  });
  if (!receipt) throw new PurchaseError("missing");

  const wanted = input.lines.filter((l) => Number.isFinite(l.qty) && l.qty !== 0);
  if (wanted.length === 0) throw new PurchaseError("empty");
  for (const l of wanted) {
    if (l.qty < 0) throw new PurchaseError("bad_qty");
    if (!l.stockItemId || !l.warehouseId || !l.uomId) throw new PurchaseError("bad_item");
  }

  // Convert to base UoM first (reads take no locks), then check the return
  // against what is left of the receipt.
  const remaining = await remainingFor(input.receiptId);
  const prepared: PreparedMovement[] = [];
  const used = new Map<string, number>();
  for (const line of wanted) {
    const p = await prepareMovement({
      kind: "purchase_return",
      stockItemId: line.stockItemId,
      warehouseId: line.warehouseId,
      lines: [{ uomId: line.uomId, qty: line.qty }],
      note: input.note ?? null,
      occurredAt: input.occurredAt ?? new Date(),
      enteredById: input.enteredById,
      refType: "purchase_return",
      refId: input.receiptId,
    });
    const key = `${p.itemId}>${p.warehouseId}`;
    const left = (remaining.get(key) ?? 0) - (used.get(key) ?? 0);
    if (p.qty > left + 1e-9) throw new PurchaseError("too_much", `${p.itemCode}: ${p.qty} > ${left}`);
    used.set(key, (used.get(key) ?? 0) + p.qty);
    prepared.push(p);
  }

  const movementIds = await prisma.$transaction(async (tx) => {
    const ids: string[] = [];
    for (const p of prepared) {
      const { movementId } = await applyMovement(tx, p);
      ids.push(movementId);
    }
    return ids;
  });

  await recordAudit({
    accountId: input.enteredById,
    action: "purchase_return_created",
    entity: "purchase_receipt",
    entityId: input.receiptId,
    after: { lines: prepared.map((p) => ({ item: p.itemCode, qty: p.qty })) },
  });
  return { movementIds };
}

async function remainingFor(receiptId: string): Promise<Map<string, number>> {
  const states = await listReceiptReturnState(receiptId);
  return new Map(states.map((s) => [`${s.stockItemId}>${s.warehouseId}`, s.remaining]));
}
