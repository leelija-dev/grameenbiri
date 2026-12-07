import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, UOM, resetBalances, seedFixtures } from "@test/service-fixtures";

import { recordMovementAction } from "./actions";

/**
 * Stock movement action tests (PLAN M3).
 *
 * The interesting case is the one that used to 500: the browser sends raw
 * text (type=number cannot hold Bengali digits), so "১০" must become 10 - if
 * it stayed NaN the INSERT failed with `Column 'quantity' cannot be null`.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await resetBalances();
});

/** A movement form with Bengali qty by default. */
function moveForm(overrides: Record<string, string> = {}, qty = "৭"): FormData {
  const fd = form({
    kind: "purchase",
    stockItemId: FIX.itemId,
    warehouseId: FIX.warehouseId,
    occurredAt: "2026-12-01",
    note: "",
    ...overrides,
  });
  fd.append("uom", UOM.gram);
  fd.append("qty", qty);
  return fd;
}

async function setBalance(qty: number): Promise<void> {
  await prisma.stockBalance.update({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
    data: { quantity: qty },
  });
}

async function balance(): Promise<number> {
  const row = await prisma.stockBalance.findUnique({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
  });
  return row ? Number(row.quantity) : Number.NaN;
}

describe("recordMovementAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(recordMovementAction(moveForm())).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without stock.write", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });
    actAs("no-such-user");
    await expect(recordMovementAction(moveForm())).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    // stock_movement is append-only: assert the count did not move.
    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(before);
  });

  it("accepts a qty typed in BENGALI digits", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });

    await recordMovementAction(moveForm({}, "৭")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/movements?msg=created");
    expect(await balance()).toBe(7);
    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(
      before + 1,
    );
  });

  it("accepts grouped Bengali digits", async () => {
    await recordMovementAction(moveForm({}, "১,২৩৪")).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/movements?msg=created");
    expect(await balance()).toBe(1234);
  });

  it("maps an oversell to err=insufficient and changes nothing", async () => {
    const before = await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } });
    await setBalance(100);
    // to_agent is an OUTFLOW - a purchase would simply add stock and never fail.
    await recordMovementAction(moveForm({ kind: "to_agent" }, "৫০০")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/movements?err=insufficient");
    expect(await balance()).toBe(100);
    expect(await prisma.stockMovement.count({ where: { stockItemId: FIX.itemId } })).toBe(before);
  });

  it("maps missing required fields to err=empty", async () => {
    await recordMovementAction(moveForm({ stockItemId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/movements?err=empty");
  });

  it("maps an unparseable qty to err=bad_qty rather than a 500", async () => {
    await setBalance(100);
    await recordMovementAction(moveForm({}, "not-a-number")).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/movements?err=bad_qty");
    expect(await balance()).toBe(100);
  });

  it("maps an invalid kind to err=bad_qty", async () => {
    await recordMovementAction(moveForm({ kind: "teleport" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/movements?err=bad_qty");
  });

  it("maps an unknown warehouse to its service error code", async () => {
    await recordMovementAction(moveForm({ warehouseId: "ghost" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/movements?err=warehouse_missing");
  });
});
