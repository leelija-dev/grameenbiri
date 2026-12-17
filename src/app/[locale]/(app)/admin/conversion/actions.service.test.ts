import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { saveConversionAction } from "./actions";

/**
 * Packaging conversion config: the single packet item an entry posts its
 * draw under, plus the four "biri per packet" rates and brand -> output item
 * mapping kept for the brand split. The values are global (read by packaging
 * create), so each test starts from the seeded defaults instead of inheriting
 * the previous write.
 */

const DEFAULTS = {
  binduBiriPerPacket: 0,
  gramBiriPerPacket: 0,
  filterBiriPerPacket: 0,
  otherBiriPerPacket: 0,
  binduItemId: null as string | null,
  gramItemId: null as string | null,
  filterItemId: null as string | null,
  otherItemId: null as string | null,
  packagingOutputItemId: null as string | null,
};

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.appSetting.update({ where: { id: "singleton" }, data: DEFAULTS });
});

// form() takes strings only; DEFAULTS holds the database shape.
const base: Record<string, string> = {
  outputItemId: FIX.itemId,
  rate_bindu: "20",
  rate_gram: "10",
  rate_filter: "25",
  rate_other: "0",
  item_bindu: FIX.itemId,
  item_gram: FIX.itemId2,
  item_filter: "",
  item_other: "",
};

describe("saveConversionAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(saveConversionAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without settings.manage", async () => {
    actAs("no-such-user");
    await expect(saveConversionAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(Number(row.binduBiriPerPacket)).toBe(0);
    expect(row.binduItemId).toBeNull();
  });

  it("saves rates and mapping and audits them", async () => {
    await saveConversionAction(form(base)).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/conversion?msg=1");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(Number(row.binduBiriPerPacket)).toBe(20);
    expect(Number(row.gramBiriPerPacket)).toBe(10);
    expect(Number(row.filterBiriPerPacket)).toBe(25);
    expect(Number(row.otherBiriPerPacket)).toBe(0);
    expect(row.binduItemId).toBe(FIX.itemId);
    expect(row.gramItemId).toBe(FIX.itemId2);
    // Empty dropdown clears the mapping rather than leaving a stale id.
    expect(row.filterItemId).toBeNull();
    // The packet item an entry posts its draw under travels with the same save.
    expect(row.packagingOutputItemId).toBe(FIX.itemId);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "conversion_updated" },
      orderBy: { createdAt: "desc" },
    });
    // Decimal serialises to a string in the JSON audit payload.
    expect(audit?.after).toMatchObject({
      binduBiriPerPacket: "20",
      binduItemId: FIX.itemId,
      packagingOutputItemId: FIX.itemId,
    });
  });

  it("clears the packet item when its dropdown is empty", async () => {
    await saveConversionAction(form({ ...base, outputItemId: "" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/conversion?msg=1");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.packagingOutputItemId).toBeNull();
    // Rates and brand mappings are untouched by the empty dropdown.
    expect(Number(row.binduBiriPerPacket)).toBe(20);
    expect(row.binduItemId).toBe(FIX.itemId);
  });

  it("rejects a packet item id that does not exist with err=item", async () => {
    await saveConversionAction(form({ ...base, outputItemId: "no-such-item" })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/admin/conversion?err=item");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.packagingOutputItemId).toBeNull();
    expect(row.binduItemId).toBeNull(); // nothing at all was written
  });

  it("parses BENGALI digits", async () => {
    await saveConversionAction(form({ ...base, rate_bindu: "২০" })).catch(() => undefined);

    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(Number(row.binduBiriPerPacket)).toBe(20);
  });

  it("rejects a negative rate with err=rate and writes nothing", async () => {
    await saveConversionAction(form({ ...base, rate_gram: "-5" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/conversion?err=rate");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(Number(row.binduBiriPerPacket)).toBe(0);
    expect(row.binduItemId).toBeNull();
  });

  it("rejects a non-numeric rate with err=rate", async () => {
    await saveConversionAction(form({ ...base, rate_bindu: "twenty" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/conversion?err=rate");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(Number(row.binduBiriPerPacket)).toBe(0);
  });

  it("rejects an item id that does not exist with err=item", async () => {
    await saveConversionAction(form({ ...base, item_bindu: "no-such-item" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/conversion?err=item");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.binduItemId).toBeNull();
    expect(Number(row.binduBiriPerPacket)).toBe(0);
  });

  it("accepts an empty item for every brand (mapping optional)", async () => {
    await saveConversionAction(
      form({
        ...base,
        item_bindu: "",
        item_gram: "",
        item_filter: "",
        item_other: "",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/conversion?msg=1");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.binduItemId).toBeNull();
    expect(row.gramItemId).toBeNull();
    // Rates are still saved even when nothing is mapped yet.
    expect(Number(row.binduBiriPerPacket)).toBe(20);
  });
});
