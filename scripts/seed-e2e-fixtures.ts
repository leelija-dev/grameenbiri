/**
 * E2E fixtures for PLAN §9's 10 Playwright journeys.
 *
 * Runs on top of `prisma db seed` (roles, UoMs, settings, the admin) and adds
 * only what the journeys need:
 *
 *   - a phone on the admin           -> the "login by phone" journey
 *   - a viewer account               -> the read-only / redirect journey
 *   - warehouse + 3 items + balances -> recipes, dispatches, register footer
 *   - 3 agents                        -> agent journeys
 *   - ONE seeded week (last week)     -> settlement + week-2 carry-forward
 *
 * Everything is synthetic (PLAN §9: "Data: synthetic fixtures only").
 * IDs are FIXED strings so tests can navigate/select by value instead of
 * scraping cuids out of the DOM.
 *
 * Safety: refuses to run unless the DATABASE_URL database ends in `_e2e`.
 *
 * Run: pnpm exec tsx scripts/seed-e2e-fixtures.ts   (env from .env.e2e.local)
 */
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { weekBounds } from "@/server/registers/formulas";
import {
  addRecordMovement,
  openWeekForAgent,
  saveDailyEntries,
} from "@/server/registers/records";

// ---------------------------------------------------------------------------
// Safety guard: this script only ever writes to a *_e2e database.
// ---------------------------------------------------------------------------
const url = process.env.DATABASE_URL ?? "";
const dbName = url.match(/^[^:]+:\/\/[^/]+\/([^?]+)/)?.[1] ?? "";
if (!dbName.endsWith("_e2e")) {
  console.error(`REFUSING: fixtures only run against a *_e2e database (got '${dbName || "none"}').`);
  process.exit(1);
}

const ADMIN_EMAIL = process.env.ADMIN_EMAIL?.trim() || "e2e.admin@grameenbiri.local";
const VIEWER_EMAIL = "e2e.viewer@grameenbiri.local";
const VIEWER_PASSWORD = "E2e#Viewer2026";

// Fixed ids - referenced from e2e/*.spec.ts.
const WH = "e2e-wh";
const TOBACCO = "e2e-tobacco";
const LEAF = "e2e-leaf";
const BLEND = "e2e-blend";
// Stock split (2026-12-17): the Agent Biri menu handles `finished` (loose biri
// handed back by an agent) and the Packaged Product menu handles `brand`
// (the packed product). Fixed ids so the journeys can select them by value.
const BIRI = "e2e-biri";
const PACKET = "e2e-packet";
const PACKAGER = "e2e-pk-1";
const AG1 = "e2e-ag-1";
const AG2 = "e2e-ag-2";
const AG3 = "e2e-ag-3";

async function main() {
  // 1. Admin phone (login-by-phone journey).
  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  if (!admin) throw new Error(`admin ${ADMIN_EMAIL} not found - run prisma db seed first`);
  await prisma.user.update({ where: { id: admin.id }, data: { phone: "01700000001" } });
  console.log(`admin phone: 01700000001 (${admin.email})`);

  // 2. Viewer account (read-only journey).
  const viewerRole = await prisma.role.findUnique({ where: { code: "viewer" } });
  if (!viewerRole) throw new Error("role 'viewer' not found - run prisma db seed first");
  const viewerHash = await bcrypt.hash(VIEWER_PASSWORD, 12);
  await prisma.user.upsert({
    where: { email: VIEWER_EMAIL },
    update: {},
    create: {
      email: VIEWER_EMAIL,
      name: "E2E Viewer",
      passwordHash: viewerHash,
      locale: "bn",
      roles: { create: [{ roleId: viewerRole.id }] },
    },
  });
  console.log(`viewer: ${VIEWER_EMAIL}`);

  // 3. Warehouse.
  await prisma.warehouse.upsert({
    where: { id: WH },
    update: {},
    create: { id: WH, code: "E2E-WH", nameBn: "ইউটিএস গুদাম", nameEn: "E2E Warehouse" },
  });

  const gram = await prisma.uom.findUnique({ where: { code: "gram" } });
  if (!gram) throw new Error("uom 'gram' not found - run prisma db seed first");

  // 4. Items. E2E-TOBACCO is the ONLY item with a consumption rate, so the
  //    register footer renders exactly one material row (deterministic
  //    assertions). E2E-BLEND is the recipe output.
  const items = [
    {
      id: TOBACCO,
      code: "E2E-TOBACCO",
      nameBn: "তামাক (ইউটিএস)",
      nameEn: "E2E Tobacco",
      kind: "raw" as const,
      consumptionPerPic: 0.44,
    },
    {
      id: LEAF,
      code: "E2E-LEAF",
      nameBn: "পাতা (ইউটিএস)",
      nameEn: "E2E Leaf",
      kind: "raw" as const,
      consumptionPerPic: null,
    },
    {
      id: BLEND,
      code: "E2E-BLEND",
      nameBn: "মিশ্রণ (ইউটিএস)",
      nameEn: "E2E Blend",
      kind: "blend" as const,
      consumptionPerPic: null,
    },
    {
      id: BIRI,
      code: "E2E-BIRI",
      nameBn: "বিডি (ইউটিএস)",
      nameEn: "E2E Biri",
      kind: "finished" as const,
      consumptionPerPic: null,
    },
    {
      id: PACKET,
      code: "E2E-PACKET",
      nameBn: "প্যাকেট (ইউটিএস)",
      nameEn: "E2E Packet",
      kind: "brand" as const,
      consumptionPerPic: null,
    },
  ];
  for (const it of items) {
    const existing = await prisma.stockItem.findUnique({ where: { id: it.id } });
    if (existing) continue;
    await prisma.stockItem.create({
      data: {
        id: it.id,
        code: it.code,
        nameBn: it.nameBn,
        nameEn: it.nameEn,
        uomId: gram.id,
        kind: it.kind,
        consumptionPerPic: it.consumptionPerPic,
        ...(it.consumptionPerPic != null
          ? { rates: { create: { consumptionPerPic: it.consumptionPerPic, createdById: admin.id } } }
          : {}),
      },
    });
  }
  console.log(`items: ${items.map((i) => i.code).join(", ")}`);

  // 5. Opening balances: 10 000 g of each raw in the E2E warehouse.
  for (const itemId of [TOBACCO, LEAF]) {
    const already = await prisma.stockMovement.count({
      where: { stockItemId: itemId, warehouseId: WH },
    });
    if (already > 0) continue;
    const { createMovement } = await import("@/server/stock/movements");
    await createMovement({
      kind: "purchase",
      stockItemId: itemId,
      warehouseId: WH,
      lines: [{ uomId: gram.id, qty: 10_000 }],
      note: "E2E fixture",
      enteredById: admin.id,
    });
  }
  console.log("balances: 10000 g x2");

  // 5b. Packaging conversion: the packet item an entry posts its whole draw
  //     back under (no brand split is recorded yet), plus the rates and
  //     brand mappings kept for when the split lands. e2e/05-packaging.spec.ts
  //     draws 90 biri OUT and gets 90 back as E2E-BLEND.
  //
  //     defaultLocale is pinned to "bn" here: the PRODUCT default is English
  //     (routing.defaultLocale = "en"), but every e2e assertion below is
  //     Bengali copy on a bare url, so the test environment keeps Bengali as
  //     ITS platform default. e2e/08-locale.spec.ts flips it to prove the
  //     setting still drives a bare url.
  await prisma.appSetting.upsert({
    where: { id: "singleton" },
    update: {
      defaultLocale: "bn",
      binduBiriPerPacket: 2,
      gramBiriPerPacket: 3,
      filterBiriPerPacket: 1,
      otherBiriPerPacket: 1,
      binduItemId: BLEND,
      gramItemId: BLEND,
      filterItemId: BLEND,
      otherItemId: BLEND,
      packagingOutputItemId: BLEND,
    },
    create: {
      id: "singleton",
      defaultLocale: "bn",
      binduBiriPerPacket: 2,
      gramBiriPerPacket: 3,
      filterBiriPerPacket: 1,
      otherBiriPerPacket: 1,
      binduItemId: BLEND,
      gramItemId: BLEND,
      filterItemId: BLEND,
      otherItemId: BLEND,
      packagingOutputItemId: BLEND,
    },
  });
  console.log("conversion: packet item -> E2E-BLEND (rates 2/3/1/1 for the brand split)");

  // 6. Agents.
  //    AG-1 / AG-3 have no records -> their first week starts at opening 0.
  //    AG-2 gets a seeded record in LAST week further down -> this week's
  //    opening carries its জের forward LIVE, and the settlement journey
  //    prices that week without any close (weeks never freeze).
  const agents = [
    { id: AG1, code: "E2E-AG-1", name: "E2E Agent One", payPerBiri: 0.21, address: "হাট রোড, বাড়ি ১২" },
    { id: AG2, code: "E2E-AG-2", name: "E2E Agent Two", payPerBiri: 0.18, address: "চৌমাথা, গলি ৪" },
    { id: AG3, code: "E2E-AG-3", name: "E2E Agent Three", payPerBiri: 0.19, address: "রেলগেট, ঘর ৭" },
  ];
  for (const a of agents) {
    // Upsert (not create-if-missing) so a re-run still gets the address the
    // agent list now renders.
    await prisma.agent.upsert({
      where: { id: a.id },
      update: { address: a.address },
      create: {
        id: a.id,
        code: a.code,
        name: a.name,
        address: a.address,
        payPerBiri: a.payPerBiri,
        // Only tobacco is assigned -> the register footer has exactly one
        // material row (footerMaterials returns the agent's list as-is).
        materials: { create: [{ stockItemId: TOBACCO }] },
      },
    });
  }
  console.log(`agents: ${agents.map((a) => a.code).join(", ")}`);

  // 6b. One packaging agent (Stock → Agent Biri hands biri to it, Stock →
  //     Packaged Product receives batches back from it).
  await prisma.packagingAgent.upsert({
    where: { id: PACKAGER },
    update: {},
    create: { id: PACKAGER, code: "E2E-PK-1", name: "E2E Packer", phone: "01700000009" },
  });
  console.log(`packaging agent: E2E-PK-1`);
  // 7. One seeded week for AG-2, LAST week (Monday of last week).
  //    Kept out of the weeks the week journeys write to, so their
  //    "Sl. 01" assertions stay stable. Nothing is closed: the carry and
  //    the settlement read it live.
  const existingRecord = await prisma.weeklyRecord.findFirst({
    where: { agentId: AG2 },
  });
  if (!existingRecord) {
    const startDay =
      (await prisma.appSetting.findUnique({ where: { id: "singleton" } }))?.weekStartDay ?? 1;
    const thisWeek = weekBounds(new Date(), startDay);
    const lastWeek = weekBounds(new Date(thisWeek.start.getTime() - 7 * 86_400_000), startDay);
    const iso = lastWeek.start.toISOString().slice(0, 10);

    const ctx = { userId: admin.id, canAssign: true };
    const rec = await openWeekForAgent({ agentId: AG2, weekStartIso: iso }, ctx);
    // net 1000 + scrap 100, 2000 g given to the agent @ 0.44
    //   -> expense 484, জের 1516 (the week-2 carry-forward assertion)
    // The give posts a real `to_agent` outflow, which is why step 5 seeds
    // 10 000 g of tobacco into the E2E warehouse first.
    await saveDailyEntries(rec.id, [{ dateIso: iso, net: 1000, scrap: 100 }], ctx);
    await addRecordMovement(rec.id, { kind: "given", stockItemId: TOBACCO, qty: 2000 }, ctx);
    console.log(`seeded week: AG-2 @ ${iso} (record ${rec.id})`);
  } else {
    console.log("seeded week: already present");
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
