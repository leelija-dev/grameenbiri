import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  PurchaseError,
  createPurchaseReceipt,
  getReceiptImage,
  listPurchaseReceipts,
  listReceiptLines,
  listReceiptReturnState,
  returnPurchaseLines,
  validateImage,
} from "@/server/stock/purchases";

import { FIX, UOM, resetBalances, seedFixtures } from "../../../test/service-fixtures";

/**
 * Purchase receipt service tests (stock split 2026-12-17).
 *
 * The invariants worth a real database:
 *  - a receipt is a header; its lines ARE `purchase` movements stamped with
 *    refType/refId (one source of quantity truth, no second qty store);
 *  - the whole thing is ONE transaction: a bad line leaves no receipt behind;
 *  - the image is validated BEFORE it can reach the database.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  await resetBalances();
  // Receipts are not append-only and nothing references them across suites.
  await prisma.purchaseReceipt.deleteMany({});
});

function receipt(patch: Record<string, unknown> = {}) {
  return {
    receiptDateIso: "2026-12-01",
    supplier: "Test Supplier",
    note: "weekly buy",
    totalAmount: 1500,
    items: [
      {
        stockItemId: FIX.itemId,
        warehouseId: FIX.warehouseId,
        lines: [{ uomId: UOM.gram, qty: 100 }],
      },
    ],
    enteredById: FIX.userId,
    ...patch,
  } as Parameters<typeof createPurchaseReceipt>[0];
}

async function balance(): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: { stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId } },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

describe("createPurchaseReceipt", () => {
  it("creates the header and posts one purchase movement per line", async () => {
    const { receiptId } = await createPurchaseReceipt(receipt());

    const rows = await listPurchaseReceipts();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(receiptId);
    expect(rows[0].supplier).toBe("Test Supplier");
    expect(Number(rows[0].totalAmount)).toBe(1500);
    expect(rows[0].enteredBy?.name).toBe("Service Fixture");

    const lines = await listReceiptLines(receiptId);
    expect(lines).toHaveLength(1);
    expect(lines[0].stockItem.code).toBe(FIX.itemCode);
    expect(Number(lines[0].quantity)).toBe(100);

    expect(await balance()).toBe(100);
  });

  it("posts a movement per line in ONE transaction", async () => {
    const { receiptId } = await createPurchaseReceipt(
      receipt({
        items: [
          {
            stockItemId: FIX.itemId,
            warehouseId: FIX.warehouseId,
            lines: [{ uomId: UOM.gram, qty: 60 }],
          },
          {
            stockItemId: FIX.itemId2,
            warehouseId: FIX.warehouseId,
            lines: [{ uomId: UOM.gram, qty: 40 }],
          },
        ],
      }),
    );

    const lines = await listReceiptLines(receiptId);
    expect(lines).toHaveLength(2);
    expect(await balance()).toBe(60);
  });

  it("rolls the WHOLE receipt back when one line is bad", async () => {
    await expect(
      createPurchaseReceipt(
        receipt({
          items: [
            {
              stockItemId: FIX.itemId,
              warehouseId: FIX.warehouseId,
              lines: [{ uomId: UOM.gram, qty: 60 }],
            },
            {
              stockItemId: "no-such-item",
              warehouseId: FIX.warehouseId,
              lines: [{ uomId: UOM.gram, qty: 40 }],
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({ name: "StockError" });

    expect(await prisma.purchaseReceipt.count()).toBe(0);
    expect(await balance()).toBe(0); // the good line never landed
  });

  it("rejects an unparseable date", async () => {
    await expect(createPurchaseReceipt(receipt({ receiptDateIso: "nope" }))).rejects.toMatchObject({
      code: "bad_date",
    });
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });

  it("rejects an empty receipt", async () => {
    await expect(createPurchaseReceipt(receipt({ items: [] }))).rejects.toMatchObject({
      code: "empty",
    });
  });

  it("accepts Bengali digits in a quantity", async () => {
    const { receiptId } = await createPurchaseReceipt(
      receipt({
        items: [
          {
            stockItemId: FIX.itemId,
            warehouseId: FIX.warehouseId,
            lines: [{ uomId: UOM.gram, qty: 7 }],
          },
        ],
        note: "৭",
      }),
    );
    expect(await listReceiptLines(receiptId)).toHaveLength(1);
    expect(await balance()).toBe(7);
  });

  it("writes an audit row", async () => {
    const { receiptId } = await createPurchaseReceipt(receipt());
    const audit = await prisma.auditLog.findFirst({
      where: { action: "purchase_receipt_created", entityId: receiptId },
    });
    expect(audit?.after).toMatchObject({ supplier: "Test Supplier" });
  });

  it("stores line amounts on the movements and derives the header total from them", async () => {
    const { receiptId } = await createPurchaseReceipt(
      receipt({
        totalAmount: null,
        items: [
          {
            stockItemId: FIX.itemId,
            warehouseId: FIX.warehouseId,
            lines: [{ uomId: UOM.gram, qty: 100 }],
            lineAmount: 900,
          },
        ],
      }),
    );

    // The form's total was empty, so the priced lines ARE the header total -
    // what the payment history reads as this receipt's amount.
    const rows = await listPurchaseReceipts();
    expect(Number(rows[0].totalAmount)).toBe(900);

    const lines = await listReceiptLines(receiptId);
    expect(Number(lines[0].lineAmount)).toBe(900);
  });

  it("keeps an explicit header total over the sum of the lines", async () => {
    const { receiptId } = await createPurchaseReceipt(
      receipt({
        totalAmount: 1200,
        items: [
          {
            stockItemId: FIX.itemId,
            warehouseId: FIX.warehouseId,
            lines: [{ uomId: UOM.gram, qty: 100 }],
            lineAmount: 900,
          },
        ],
      }),
    );
    const rows = await listPurchaseReceipts();
    expect(rows[0].id).toBe(receiptId);
    expect(Number(rows[0].totalAmount)).toBe(1200);
  });

  it("rejects a negative line amount", async () => {
    await expect(
      createPurchaseReceipt(
        receipt({
          items: [
            {
              stockItemId: FIX.itemId,
              warehouseId: FIX.warehouseId,
              lines: [{ uomId: UOM.gram, qty: 100 }],
              lineAmount: -5,
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: "bad_qty" });
    expect(await prisma.purchaseReceipt.count()).toBe(0);
  });
});

describe("returnPurchaseLines", () => {
  it("returns part of a receipt: stock leaves and the ledger nets out", async () => {
    const { receiptId } = await createPurchaseReceipt(receipt());

    await returnPurchaseLines({
      receiptId,
      lines: [{ stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, uomId: UOM.gram, qty: 40 }],
      enteredById: FIX.userId,
    });

    expect(await balance()).toBe(60);

    const state = await listReceiptReturnState(receiptId);
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ purchased: 100, returned: 40, remaining: 60 });

    const returns = await prisma.stockMovement.findMany({
      where: { refType: "purchase_return", refId: receiptId },
    });
    expect(returns).toHaveLength(1);
    expect(returns[0].kind).toBe("purchase_return");
    expect(Number(returns[0].quantity)).toBe(40);
  });

  it("rejects a return larger than what is left of the receipt", async () => {
    const { receiptId } = await createPurchaseReceipt(receipt());

    await expect(
      returnPurchaseLines({
        receiptId,
        lines: [{ stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, uomId: UOM.gram, qty: 150 }],
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "too_much" });

    expect(await balance()).toBe(100); // nothing moved
    expect(
      await prisma.stockMovement.count({ where: { refType: "purchase_return", refId: receiptId } }),
    ).toBe(0);
  });

  it("refuses a line that is not on the receipt", async () => {
    const { receiptId } = await createPurchaseReceipt(receipt());

    await expect(
      returnPurchaseLines({
        receiptId,
        lines: [{ stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId, uomId: UOM.gram, qty: 10 }],
        enteredById: FIX.userId,
      }),
    ).rejects.toMatchObject({ code: "too_much" });
    expect(await balance()).toBe(100);
  });
});

describe("validateImage", () => {
  it("accepts an allow-listed mime under the cap", () => {
    const out = validateImage(Buffer.from("png"), "image/png");
    expect(out.mime).toBe("image/png");
    expect(out.bytes).toBeInstanceOf(Uint8Array);
    expect(out.bytes?.length).toBe(3);
  });

  it("treats a missing image as null, not an error", () => {
    expect(validateImage(null, null)).toEqual({ bytes: null, mime: null });
    expect(validateImage(Buffer.alloc(0), "image/png")).toEqual({ bytes: null, mime: null });
  });

  it("rejects a non-image mime (an executable payload)", () => {
    expect(() => validateImage(Buffer.from("x"), "application/x-sh")).toThrow(PurchaseError);
    expect(() => validateImage(Buffer.from("x"), "text/html")).toThrow(PurchaseError);
  });

  it("rejects an oversized image", () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1);
    expect(() => validateImage(big, "image/jpeg")).toThrow(PurchaseError);
  });
});

describe("getReceiptImage", () => {
  it("returns the bytes it stored and null for a receipt without one", async () => {
    const withImage = await createPurchaseReceipt(
      receipt({ imageBytes: Buffer.from("hello"), imageMime: "image/png" }),
    );
    const without = await createPurchaseReceipt(
      receipt({ receiptDateIso: "2026-12-02", imageBytes: null, imageMime: null }),
    );

    const stored = await getReceiptImage(withImage.receiptId);
    expect(stored?.mime).toBe("image/png");
    expect(Buffer.from(stored!.bytes).toString()).toBe("hello");

    expect(await getReceiptImage(without.receiptId)).toBeNull();
    expect(await getReceiptImage("no-such-id")).toBeNull();
  });
});
