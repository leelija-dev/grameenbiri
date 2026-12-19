/**
 * Shared fixtures for SERVICE tests (pnpm test:service).
 *
 * Fixed ids + codes so every run is deterministic and re-runnable: `seed()`
 * starts by cleaning, so a crashed previous run cannot leave debris that makes
 * the next one fail for the wrong reason.
 *
 * Test files run sequentially (vitest.service.config.mts, fileParallelism:
 * false) and all share this one world - a file that needs extra entities
 * should create them itself with its own `svc-` prefixed ids.
 *
 * Lives outside src/ on purpose - it is test-only code and must not count
 * towards the coverage numbers it helps produce.
 */
import { prisma } from "@/lib/db";

/** Fixed identifiers. Anything a service test writes should reference these. */
export const FIX = {
  userId: "svc-user-1",
  userEmail: "svc-fixture@grameenbiri.local",
  agentId: "svc-agent-1",
  agentCode: "SVC-AG-01",
  /** Second agent: a week's Sl. No. sequence needs two records in it. */
  agentId2: "svc-agent-2",
  agentCode2: "SVC-AG-02",
  /** A different staff member, for row-scoping (book assignment) tests. */
  ownerId: "svc-owner-1",
  ownerEmail: "svc-owner@grameenbiri.local",
  bookId: "svc-book-1",
  bookCode: "SVC-BOOK-1",
  recordId: "svc-record-1",
  /**
   * Second record, in a later week. Tests that CLOSE a record must use this
   * one: weekly_closing rows are append-only, so a closed record can never be
   * deleted and would break every later suite's teardown. Its mutable fields
   * (status/isFinal) are reset by seedFixtures instead.
   */
  recordId2: "svc-record-2",
  week2Start: "2026-12-07",
  week2End: "2026-12-13",
  warehouseId: "svc-wh-1",
  warehouseCode: "SVC-WH-1",
  /** Second warehouse: multi-warehouse balance tests need a real pair. */
  warehouseId2: "svc-wh-2",
  warehouseCode2: "SVC-WH-2",
  itemId: "svc-item-1",
  itemCode: "SVC-RAW-1",
  /** Second item: lets a test move one item successfully and another not. */
  itemId2: "svc-item-2",
  itemCode2: "SVC-RAW-2",
  /** A UoM with no conversion path to anything - for no_path assertions. */
  orphanUomId: "svc-uom-orphan",
  orphanUomCode: "SVC-ORPHAN",
  /** A Monday, matching the app's configurable week start. */
  weekStart: "2026-11-30",
  weekEnd: "2026-12-06",
} as const;

/**
 * Resolved by seedFixtures(): the seeded UoM ids (the catalog comes from
 * prisma/seed.ts, so they are cuids we cannot hard-code).
 */
export const UOM: Record<string, string> = {
  gram: "",
  bag: "",
  pic: "",
  packet: "",
  piece: "",
};

/**
 * Remove everything a service test may have created. Children first.
 *
 * StockMovement is deliberately absent: it is append-only (a DB trigger
 * rejects UPDATE and DELETE), so movements accumulate in this disposable
 * database forever. Tests must assert on the movement a call RETURNS rather
 * than on global list lengths. Balances, which have no trigger, are reset to
 * zero instead - see seedFixtures().
 */
export async function cleanPayments(): Promise<void> {
  await prisma.paymentRecord.deleteMany({
    where: {
      OR: [
        { recordedById: FIX.userId },
        { partyId: { in: [FIX.agentId, FIX.recordId, FIX.userId] } },
      ],
    },
  });
}

/**
 * Clear a record's mutable children. weekly_closing is deliberately absent:
 * those rows are append-only (DB trigger), which is exactly why a closed
 * record cannot be torn down - see FIX.recordId2.
 */
async function clearRecordChildren(recordId: string): Promise<void> {
  await prisma.registerDailyEntry.deleteMany({ where: { weeklyRecordId: recordId } });
  await prisma.recordMovement.deleteMany({ where: { weeklyRecordId: recordId } });
  await prisma.recordPayment.deleteMany({ where: { weeklyRecordId: recordId } });
  await prisma.recordMaterial.deleteMany({ where: { weeklyRecordId: recordId } });
}

export async function cleanFixtures(): Promise<void> {
  await cleanPayments();
  await prisma.stockBalance.deleteMany({
    where: {
      stockItemId: { in: [FIX.itemId, FIX.itemId2] },
      warehouseId: { in: [FIX.warehouseId, FIX.warehouseId2] },
    },
  });
  // Item and warehouse are deliberately NOT deleted: stock_movement rows are
  // append-only and reference them forever, so deleting would violate the FK.
  // seedFixtures() upserts them instead - they behave like the seeded UoM
  // catalog: created once, then reused by every run.
  await clearRecordChildren(FIX.recordId);
  await clearRecordChildren(FIX.recordId2);
  // Every record except the one that may hold append-only closings - that one
  // is reset by seedFixtures rather than deleted.
  await prisma.weeklyRecord.deleteMany({
    where: { id: { not: FIX.recordId2 } },
  });
  // Legacy dispatch rows (feature removed) still reference the agent; clear
  // them so an old database cannot block the fixtures.
  await prisma.agentDispatchItem.deleteMany({});
  await prisma.agentDispatch.deleteMany({});
  await prisma.uom.deleteMany({ where: { id: FIX.orphanUomId } });
  // Book, agent, user, warehouse, items and record 2 all stay: they are
  // referenced either by append-only rows or by record 2 itself (which cannot
  // be deleted because of its closings). seedFixtures() upserts all of them.
}

/**
 * Reset both fixture records to a fresh draft: children cleared, mutable
 * flags cleared. weekly_closing rows are NOT touched (append-only) - a test
 * that closes record 2 leaves its closings behind, which is why carry-forward
 * assertions must re-close it themselves rather than assume a clean slate.
 */
export async function resetRecords(): Promise<void> {
  for (const id of [FIX.recordId, FIX.recordId2]) {
    await clearRecordChildren(id);
  }
  await prisma.weeklyRecord.updateMany({
    where: { id: { in: [FIX.recordId, FIX.recordId2] } },
    data: { status: "open", isFinal: false, closedAt: null, finalAt: null, finalById: null },
  });
  // Records a test created (for sequence/carry-forward checks) are removed
  // between tests so a duplicate-key error cannot masquerade as a real one.
  // Only record 2 may be closed, so nothing here has append-only children.
  await prisma.weeklyRecord.deleteMany({
    where: { id: { notIn: [FIX.recordId, FIX.recordId2] } },
  });
}

/**
 * One row used to prove the append-only triggers are actually installed.
 * Reused across runs because it can never be deleted.
 */
export const APPEND_ONLY_PROBE_ID = "svc-append-only-probe";

export async function ensureAppendOnlyProbe(): Promise<{ id: string }> {
  const existing = await prisma.auditLog.findUnique({
    where: { id: APPEND_ONLY_PROBE_ID },
    select: { id: true },
  });
  if (existing) return existing;
  return prisma.auditLog.create({
    data: { id: APPEND_ONLY_PROBE_ID, action: "append_only_probe", entity: "svc" },
    select: { id: true },
  });
}

/** Global bag -> gram conversion, mirroring the dev database. */
async function ensureGlobalConversion(fromCode: string, toCode: string, factor: number): Promise<void> {
  const from = await prisma.uom.findUnique({ where: { code: fromCode } });
  const to = await prisma.uom.findUnique({ where: { code: toCode } });
  if (!from || !to) throw new Error(`seed is missing UoM ${fromCode}/${toCode}`);

  const existing = await prisma.uomConversion.findFirst({
    where: { stockItemId: null, fromUomId: from.id, toUomId: to.id },
  });
  if (existing) {
    await prisma.uomConversion.update({ where: { id: existing.id }, data: { factor } });
  } else {
    await prisma.uomConversion.create({
      data: { fromUomId: from.id, toUomId: to.id, factor, stockItemId: null },
    });
  }
}

/**
 * Reset the fixture balance to zero. Used as `beforeEach` so every test starts
 * from a known state even though StockMovement rows (which caused the balance)
 * can never be deleted.
 */
export async function resetBalances(): Promise<void> {
  await prisma.stockBalance.updateMany({
    where: {
      stockItemId: { in: [FIX.itemId, FIX.itemId2] },
      warehouseId: { in: [FIX.warehouseId, FIX.warehouseId2] },
    },
    data: { quantity: 0 },
  });
  // item 2 usually has no balance row at all (it exists to be the item that
  // FAILS a movement), so make sure one exists at zero.
  await prisma.stockBalance.upsert({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId },
    },
    update: { quantity: 0 },
    create: { stockItemId: FIX.itemId2, warehouseId: FIX.warehouseId, quantity: 0 },
  });
}

/**
 * Force an item's balance in a warehouse - movements now post real stock, so
 * a test that hands material to an agent needs the warehouse to hold it.
 */
export async function setBalance(
  qty: number,
  itemId: string = FIX.itemId,
  warehouseId: string = FIX.warehouseId,
): Promise<void> {
  await prisma.stockBalance.upsert({
    where: { stockItemId_warehouseId: { stockItemId: itemId, warehouseId } },
    update: { quantity: qty },
    create: { stockItemId: itemId, warehouseId, quantity: qty },
  });
}

/** Create the minimal world most service tests need. */
export async function seedFixtures(): Promise<void> {
  await cleanFixtures();

  for (const code of Object.keys(UOM)) {
    const u = await prisma.uom.findUnique({ where: { code } });
    if (u) UOM[code] = u.id;
  }
  if (!UOM.gram) throw new Error("UoM catalog missing - did ensure-service-db seed run?");

  // Stray test items from EARLIER runs (or from a suite that has not run its
  // own afterAll yet) must not leak into this suite: footerMaterials treats
  // every active raw with a rate as a settlement material, so one leftover
  // item silently changes another suite's material count.
  const strays = await prisma.stockItem.findMany({
    where: { code: { startsWith: "SVC-" }, id: { notIn: [FIX.itemId, FIX.itemId2] } },
    select: { id: true },
  });
  const strayIds = strays.map((s) => s.id);
  if (strayIds.length > 0) {
    await prisma.stockBalance.deleteMany({ where: { stockItemId: { in: strayIds } } });
    await prisma.stockItem.deleteMany({ where: { id: { in: strayIds } } });
  }

  // A UoM with no conversion edges, for no_path assertions.
  await prisma.uom.upsert({
    where: { id: FIX.orphanUomId },
    update: { code: FIX.orphanUomCode },
    create: {
      id: FIX.orphanUomId,
      code: FIX.orphanUomCode,
      nameBn: "একক",
      nameEn: "Orphan",
      kind: "count",
    },
  });

  await prisma.user.upsert({
    where: { id: FIX.userId },
    update: { name: "Service Fixture", deletedAt: null, isActive: true },
    create: {
      id: FIX.userId,
      email: FIX.userEmail,
      name: "Service Fixture",
      // Not a usable password - service tests never sign in as this user.
      passwordHash: "not-a-real-hash",
      locale: "bn",
    },
  });

  // Server-action tests run the REAL requirePermission() against this user,
  // so it needs a role. Admin gives it every permission in the catalog;
  // tests that must be denied use actAs() with a different (role-less) user.
  const adminRole = await prisma.role.findUnique({ where: { code: "admin" } });
  if (adminRole) {
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: FIX.userId, roleId: adminRole.id } },
      update: {},
      create: { userId: FIX.userId, roleId: adminRole.id },
    });
  }

  await prisma.user.upsert({
    where: { id: FIX.ownerId },
    update: { name: "Service Owner", deletedAt: null, isActive: true },
    create: {
      id: FIX.ownerId,
      email: FIX.ownerEmail,
      name: "Service Owner",
      passwordHash: "not-a-real-hash",
      locale: "bn",
    },
  });

  await prisma.agent.upsert({
    where: { id: FIX.agentId },
    update: { code: FIX.agentCode, deletedAt: null, isActive: true },
    create: { id: FIX.agentId, code: FIX.agentCode, name: "Service Agent", payPerBiri: 0.21 },
  });

  await prisma.agent.upsert({
    where: { id: FIX.agentId2 },
    update: { code: FIX.agentCode2, deletedAt: null, isActive: true },
    create: { id: FIX.agentId2, code: FIX.agentCode2, name: "Service Agent 2", payPerBiri: 0.18 },
  });

  await prisma.weeklyRecord.upsert({
    where: { id: FIX.recordId },
    // Reset in case an earlier run left it final (final is mutable; only
    // closings are append-only).
    update: { status: "open", isFinal: false, closedAt: null, finalAt: null, finalById: null },
    create: {
      id: FIX.recordId,
      recordCode: "1",
      agentId: FIX.agentId,
      weekStart: new Date(FIX.weekStart),
      weekEnd: new Date(FIX.weekEnd),
      openingSource: "manual",
      status: "open",
    },
  });

  await prisma.weeklyRecord.upsert({
    where: { id: FIX.recordId2 },
    update: { status: "open", isFinal: false, closedAt: null, finalAt: null, finalById: null },
    create: {
      id: FIX.recordId2,
      recordCode: "1",
      agentId: FIX.agentId,
      weekStart: new Date(FIX.week2Start),
      weekEnd: new Date(FIX.week2End),
      openingSource: "manual",
      status: "open",
    },
  });

  // Upserts: append-only stock_movement rows reference both forever.
  await prisma.warehouse.upsert({
    where: { id: FIX.warehouseId },
    update: { code: FIX.warehouseCode },
    create: { id: FIX.warehouseId, code: FIX.warehouseCode, nameBn: "গুদাম", nameEn: "Main" },
  });

  // Second warehouse for multi-warehouse balance tests. `isActive: true` in
  // the update: a crashed test that deactivated it must not stay deactivated.
  await prisma.warehouse.upsert({
    where: { id: FIX.warehouseId2 },
    update: { code: FIX.warehouseCode2, isActive: true },
    create: {
      id: FIX.warehouseId2,
      code: FIX.warehouseCode2,
      nameBn: "দ্বিতীয় গুদাম",
      nameEn: "Second",
    },
  });

  await prisma.stockItem.upsert({
    where: { id: FIX.itemId },
    update: { code: FIX.itemCode },
    create: {
      id: FIX.itemId,
      code: FIX.itemCode,
      nameBn: "কাঁচা তামাক",
      nameEn: "Raw Tobacco",
      uomId: UOM.gram,
      kind: "raw",
      consumptionPerPic: 0.44,
    },
  });

  // Known starting balance: every test begins from zero regardless of what
  // the previous run left behind (movements themselves cannot be removed).
  await prisma.stockBalance.upsert({
    where: {
      stockItemId_warehouseId: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId },
    },
    update: { quantity: 0 },
    create: { stockItemId: FIX.itemId, warehouseId: FIX.warehouseId, quantity: 0 },
  });

  // Packaging conversion: map every brand to the fixture item so a packaging
  // entry has somewhere to put its packets. Rates are reset to 0 too - the
  // conversion-config suite writes real rates, and without this every later
  // file would inherit them. The single packet item an entry posts under
  // (no brand split yet) points at the same fixture item.
  await prisma.appSetting.upsert({
    where: { id: "singleton" },
    update: {
      binduBiriPerPacket: 0,
      gramBiriPerPacket: 0,
      filterBiriPerPacket: 0,
      otherBiriPerPacket: 0,
      binduItemId: FIX.itemId,
      gramItemId: FIX.itemId,
      filterItemId: FIX.itemId,
      otherItemId: FIX.itemId,
      packagingOutputItemId: FIX.itemId,
    },
    create: {
      id: "singleton",
      binduItemId: FIX.itemId,
      gramItemId: FIX.itemId,
      filterItemId: FIX.itemId,
      otherItemId: FIX.itemId,
      packagingOutputItemId: FIX.itemId,
    },
  });

  await prisma.stockItem.upsert({
    where: { id: FIX.itemId2 },
    update: { code: FIX.itemCode2 },
    create: {
      id: FIX.itemId2,
      code: FIX.itemCode2,
      nameBn: "কাঁচা পাতা",
      nameEn: "Raw Leaf",
      uomId: UOM.gram,
      kind: "raw",
    },
  });

  await ensureGlobalConversion("bag", "gram", 1000);
}
