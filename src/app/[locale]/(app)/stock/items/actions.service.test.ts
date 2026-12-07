import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { UOM, seedFixtures } from "@test/service-fixtures";

import { createItemAction, updateItemAction } from "./actions";

/**
 * Stock item action tests (PLAN §5.2): create + update, the rate-history
 * side effect, and the error codes the UI maps to messages.
 *
 * Permission is `warehouse.manage` (same as the warehouses page) - an odd but
 * deliberate pairing worth pinning down so a future re-shelving is a decision.
 */

const PREFIX = "SVC-ACT-IT-";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

// Teardown matters here: without it the LAST test's item survives into later
// suites, and footerMaterials' "every active raw with a rate" fallback picks
// it up - which turned a 1-material assertion in the settlement suite into 2.
afterAll(async () => {
  await prisma.stockItem.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

const base = {
  code: `${PREFIX}1`,
  nameBn: "কাঁচা পাতা",
  nameEn: "Act Leaf",
  // Getter: UOM is only populated by seedFixtures() in beforeAll, so a plain
  // `uomId: UOM.gram` would be captured as "" at module load - before the
  // seed ran - and every create would fail validation with err=code.
  get uomId() {
    return UOM.gram;
  },
  kind: "raw",
  reorderLevel: "500",
  consumptionPerPic: "0.44",
};

describe("createItemAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createItemAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without warehouse.manage", async () => {
    actAs("no-such-user");
    await expect(createItemAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.stockItem.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a missing field with err=code", async () => {
    await createItemAction(form({ ...base, code: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=code");
  });

  it("rejects a duplicate code with err=dup", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    await createItemAction(form(base)).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=dup");
  });

  it("rejects a negative rate with err=rate", async () => {
    await createItemAction(form({ ...base, consumptionPerPic: "-1" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=rate");
    expect(await prisma.stockItem.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a NON-NUMERIC rate with err=rate instead of a 500", async () => {
    // Number("abc") is NaN, which reached Prisma as an Invalid Decimal.
    await createItemAction(form({ ...base, consumptionPerPic: "abc" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=rate");
    expect(await prisma.stockItem.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a NON-NUMERIC reorder level with err=rate", async () => {
    await createItemAction(form({ ...base, reorderLevel: "abc" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=rate");
    expect(await prisma.stockItem.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("creates the item with a BENGALI rate and writes rate history", async () => {
    await createItemAction(form({ ...base, consumptionPerPic: "০.৪৪" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=created");
    const item = await prisma.stockItem.findFirstOrThrow({ where: { code: `${PREFIX}1` } });
    expect(Number(item.consumptionPerPic)).toBe(0.44);
    expect(Number(item.reorderLevel)).toBe(500);

    const history = await prisma.stockItemRate.findMany({ where: { stockItemId: item.id } });
    expect(history).toHaveLength(1);
    expect(Number(history[0].consumptionPerPic)).toBe(0.44);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "stock_item_created", entityId: item.id },
    });
    expect(audit).not.toBeNull();
  });

  it("allows an empty rate (history stays empty)", async () => {
    await createItemAction(form({ ...base, consumptionPerPic: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?msg=created");
    const item = await prisma.stockItem.findFirstOrThrow({ where: { code: `${PREFIX}1` } });
    expect(item.consumptionPerPic).toBeNull();
    expect(await prisma.stockItemRate.count({ where: { stockItemId: item.id } })).toBe(0);
  });
});

describe("updateItemAction", () => {
  it("rejects a missing id with err=code", async () => {
    await updateItemAction(form({ ...base, id: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/items?err=code");
  });

  it("updates the name and deactivates the item", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    const item = await prisma.stockItem.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateItemAction(
      form({
        id: item.id,
        nameBn: "নাম বদল",
        nameEn: "Renamed",
        reorderLevel: "250",
        consumptionPerPic: "",
        isActive: "0",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=updated");
    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: item.id } });
    expect(after.nameEn).toBe("Renamed");
    expect(Number(after.reorderLevel)).toBe(250);
    expect(after.isActive).toBe(false);
  });

  it("appends a rate-history row when the rate changes", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    const item = await prisma.stockItem.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateItemAction(
      form({
        id: item.id,
        nameBn: base.nameBn,
        nameEn: base.nameEn,
        consumptionPerPic: "০.৬",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?msg=updated");
    const history = await prisma.stockItemRate.findMany({
      where: { stockItemId: item.id },
      orderBy: { effectiveFrom: "asc" },
    });
    expect(history.map((h) => Number(h.consumptionPerPic))).toEqual([0.44, 0.6]);
  });

  it("rejects a negative rate with err=rate", async () => {
    await createItemAction(form(base)).catch(() => undefined);
    const item = await prisma.stockItem.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateItemAction(
      form({ id: item.id, nameBn: base.nameBn, nameEn: base.nameEn, consumptionPerPic: "-2" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/items?err=rate");
    const after = await prisma.stockItem.findFirstOrThrow({ where: { id: item.id } });
    expect(Number(after.consumptionPerPic)).toBe(0.44); // unchanged
  });
});
