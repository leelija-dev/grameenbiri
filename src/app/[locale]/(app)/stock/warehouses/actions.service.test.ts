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
 *
 * Since client request 2026-12-22 the create form carries no `code`: the
 * action mints the next free `WH-###` and ignores anything posted. Rows this
 * suite creates are therefore found and torn down by the GENERATED prefix
 * (the action returns only a redirect).
 */

const MINTED = "WH-"; // codes createWarehouseAction generates

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.warehouse.deleteMany({ where: { code: { startsWith: MINTED } } });
});

// Teardown matters: without it the last test's warehouse survives into later
// suites (seedFixtures deliberately never deletes warehouses).
afterAll(async () => {
  await prisma.warehouse.deleteMany({ where: { code: { startsWith: MINTED } } });
});

const base = {
  nameBn: "ডেমো গুদাম",
  nameEn: "Act Warehouse",
  address: "12 GT Road, Kolkata",
};

/** The one warehouse this suite has created (cleared before every test). */
const onlyMinted = () =>
  prisma.warehouse.findFirstOrThrow({ where: { code: { startsWith: MINTED } } });
const mintedCount = () => prisma.warehouse.count({ where: { code: { startsWith: MINTED } } });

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
    expect(await mintedCount()).toBe(0);
  });

  it("rejects a missing field with err=code", async () => {
    await createWarehouseAction(form({ ...base, nameEn: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?err=code");
  });

  it("mints a WH-### code - the form cannot supply one", async () => {
    // Two creates in a row: each gets the next free handle, and a `code`
    // posted by a crafted request is ignored rather than honoured.
    await createWarehouseAction(form(base)).catch(() => undefined);
    await createWarehouseAction(form({ ...base, nameEn: "Act Warehouse Two", code: "HIJACKED" })).catch(
      () => undefined,
    );

    expect(lastRedirect()).toBe("/stock/warehouses?msg=created");
    const rows = await prisma.warehouse.findMany({
      where: { code: { startsWith: MINTED } },
      orderBy: { code: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((w) => w.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^WH-\d{3,}$/)]),
    );
    expect(new Set(rows.map((w) => w.code)).size).toBe(2);
    expect(rows.some((w) => w.code === "HIJACKED")).toBe(false);
  });

  it("creates the warehouse with its address and audits it", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    expect(lastRedirect()).toBe("/stock/warehouses?msg=created");

    const wh = await onlyMinted();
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
    const wh = await onlyMinted();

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
    const wh = await onlyMinted();

    await updateWarehouseAction(
      form({ id: wh.id, code: "SVC-ACT-WH-HIJACK", nameBn: base.nameBn, nameEn: base.nameEn }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/stock/warehouses?msg=updated");
    const after = await prisma.warehouse.findFirstOrThrow({ where: { id: wh.id } });
    expect(after.code).toBe(wh.code); // the handle is immutable
  });

  it("clears the address when the field is posted empty", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    const wh = await onlyMinted();

    await updateWarehouseAction(
      form({ id: wh.id, code: wh.code, nameBn: base.nameBn, nameEn: base.nameEn, address: "" }),
    ).catch(() => undefined);

    const after = await prisma.warehouse.findFirstOrThrow({ where: { id: wh.id } });
    expect(after.address).toBeNull();
  });

  it("writes a warehouse_updated audit row", async () => {
    await createWarehouseAction(form(base)).catch(() => undefined);
    const wh = await onlyMinted();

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
