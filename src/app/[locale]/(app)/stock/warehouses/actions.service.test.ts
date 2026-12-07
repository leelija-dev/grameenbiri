import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { createWarehouseAction } from "./actions";

/**
 * Warehouse action tests: session -> permission -> validate -> insert ->
 * redirect. Warehouses are referenced by append-only stock movements, so this
 * suite only ever creates codes it also cleans up.
 */

const PREFIX = "SVC-WH-NEW-";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.warehouse.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

const base = {
  code: `${PREFIX}1`,
  nameBn: "নতুন গুদাম",
  nameEn: "New Warehouse",
};

describe("createWarehouseAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createWarehouseAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without warehouse.manage", async () => {
    actAs("no-such-user");
    await expect(createWarehouseAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    expect(await prisma.warehouse.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a missing field with err=code", async () => {
    await createWarehouseAction(form({ ...base, code: "  " })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?err=code");
    expect(await prisma.warehouse.count({ where: { code: { startsWith: PREFIX } } })).toBe(0);
  });

  it("rejects a duplicate code with err=dup", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    await createWarehouseAction(form({ ...base, nameEn: "Other" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/warehouses?err=dup");
    expect(await prisma.warehouse.count({ where: { code: { startsWith: PREFIX } } })).toBe(1);
  });

  it("creates the warehouse and audits it", async () => {
    await createWarehouseAction(form({ ...base, code: `${PREFIX}2` })).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/warehouses?msg=created");
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}2` } });
    expect(wh.nameBn).toBe("নতুন গুদাম");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "warehouse_created", entityId: wh.id },
    });
    expect(audit?.after).toMatchObject({ code: `${PREFIX}2` });
    expect(audit?.accountId).toBe(FIX.userId);
  });

  it("stores Bengali names verbatim (no digit parsing involved)", async () => {
    await createWarehouseAction(form({ ...base, code: `${PREFIX}3`, nameEn: "১২৩" })).catch(
      () => undefined,
    );
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}3` } });
    expect(wh.nameEn).toBe("১২৩");
  });
});
