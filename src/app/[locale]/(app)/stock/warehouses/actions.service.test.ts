import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { seedFixtures } from "@test/service-fixtures";

import { createWarehouseAction, updateWarehouseAction } from "./actions";

/**
 * Warehouse action tests: create + update, and the invariant that `code` is
 * the natural key - update must ignore it entirely, because codes are quoted
 * in register footers and report labels.
 *
 * Permission is `warehouse.manage`, shared with the stock items page.
 */

const PREFIX = "SVC-ACT-WH-";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.warehouse.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

// Teardown matters: without it the last test's warehouse survives into later
// suites (seedFixtures deliberately never deletes warehouses).
afterAll(async () => {
  await prisma.warehouse.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

const base = {
  code: `${PREFIX}1`,
  nameBn: "ডেমো গুদাম",
  nameEn: "Act Warehouse",
  address: "12 GT Road, Kolkata",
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
    await createWarehouseAction(form({ ...base, nameEn: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?err=code");
  });

  it("rejects a duplicate code with err=dup", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    await createWarehouseAction(form(base)).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?err=dup");
  });

  it("creates the warehouse with its address and audits it", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?msg=created");

    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}1` } });
    expect(wh.address).toBe(base.address);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "warehouse_created", entityId: wh.id },
    });
    expect(audit).not.toBeNull();
  });
});

describe("updateWarehouseAction", () => {
  it("rejects a missing id with err=code", async () => {
    await updateWarehouseAction(form({ ...base, id: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?err=code");
  });

  it("updates the names and the address", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateWarehouseAction(
      form({
        id: wh.id,
        code: wh.code,
        nameBn: "নাম বদল",
        nameEn: "Renamed",
        address: "42 Barrackpore Trunk Road",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/warehouses?msg=updated");
    const after = await prisma.warehouse.findFirstOrThrow({ where: { id: wh.id } });
    expect(after.nameEn).toBe("Renamed");
    expect(after.nameBn).toBe("নাম বদল");
    expect(after.address).toBe("42 Barrackpore Trunk Road");
  });

  it("IGNORES the code even when the form posts a different one", async () => {
    // `code` is the natural key - quoted in register footers and report
    // labels - so update must never change it.
    await createWarehouseAction(form(base)).catch(() => undefined);
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateWarehouseAction(
      form({ id: wh.id, code: "SVC-ACT-WH-HIJACK", nameBn: base.nameBn, nameEn: base.nameEn }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/warehouses?msg=updated");
    const after = await prisma.warehouse.findFirstOrThrow({ where: { id: wh.id } });
    expect(after.code).toBe(`${PREFIX}1`);
  });

  it("clears the address when the field is posted empty", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateWarehouseAction(
      form({ id: wh.id, code: wh.code, nameBn: base.nameBn, nameEn: base.nameEn, address: "" }),
    ).catch(() => undefined);

    const after = await prisma.warehouse.findFirstOrThrow({ where: { id: wh.id } });
    expect(after.address).toBeNull();
  });

  it("writes a warehouse_updated audit row", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: `${PREFIX}1` } });

    await updateWarehouseAction(
      form({
        id: wh.id,
        code: wh.code,
        nameBn: base.nameBn,
        nameEn: "Audited",
        address: base.address,
      }),
    ).catch(() => undefined);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "warehouse_updated", entityId: wh.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
  });
});
