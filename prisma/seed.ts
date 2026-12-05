/**
 * Seed: roles, permission catalog + role matrix (PLAN §6), default UoMs,
 * singleton settings, and the first admin.
 *
 * Run: pnpm exec prisma db seed  (registered in prisma7.config.ts)
 * Idempotent: safe to re-run; existing rows are left untouched, the admin is
 * only created when NO user exists yet (or when ADMIN_EMAIL matches none).
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";

const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ""),
});

// ---------------------------------------------------------------------------
// Permission catalog (PLAN §6) - every guard code MUST exist here.
// ---------------------------------------------------------------------------
const PERMISSIONS: { code: string; nameEn: string; nameBn: string }[] = [
  { code: "user.manage", nameEn: "Manage users", nameBn: "ব্যবহারকারী ব্যবস্থাপনা" },
  { code: "role.manage", nameEn: "Manage roles", nameBn: "রোল ব্যবস্থাপনা" },
  { code: "settings.manage", nameEn: "Manage settings", nameBn: "সেটিংস ব্যবস্থাপনা" },
  { code: "audit.read", nameEn: "Read audit log", nameBn: "অডিট লগ দেখুন" },

  { code: "stock.read", nameEn: "View stock", nameBn: "স্টক দেখুন" },
  { code: "stock.write", nameEn: "Record stock movements", nameBn: "স্টক লেনদেন লিখুন" },
  { code: "production.batch_write", nameEn: "Run production batches", nameBn: "প্রোডাকশন ব্যাচ চালান" },
  { code: "warehouse.manage", nameEn: "Manage warehouses", nameBn: "গুদাম ব্যবস্থাপনা" },
  { code: "recipe.read", nameEn: "View recipes", nameBn: "রেসিপি দেখুন" },
  { code: "recipe.manage", nameEn: "Manage recipes", nameBn: "রেসিপি ব্যবস্থাপনা" },

  { code: "register.read", nameEn: "View register books", nameBn: "রেজিস্টার বই দেখুন" },
  { code: "register.entry", nameEn: "Enter register data", nameBn: "রেজিস্টার ডেটা লিখুন" },
  { code: "register.close", nameEn: "Close register weeks", nameBn: "সপ্তাহ বন্ধ করুন" },
  { code: "register.assign_books", nameEn: "Assign books to staff", nameBn: "বই বরাদ্দ করুন" },

  { code: "agent.read", nameEn: "View agents", nameBn: "এজেন্ট দেখুন" },
  { code: "agent.manage", nameEn: "Manage agents", nameBn: "এজেন্ট ব্যবস্থাপনা" },
  { code: "agent.dispatch_write", nameEn: "Dispatch/return agent stock", nameBn: "এজেন্ট স্টক পাঠান/ফেরান" },
  { code: "agent.settlement_write", nameEn: "Record agent settlements", nameBn: "এজেন্ট হিসাব লিখুন" },

  { code: "packaging.read", nameEn: "View packaging", nameBn: "প্যাকেজিং দেখুন" },
  { code: "packaging.entry", nameEn: "Enter packaging data", nameBn: "প্যাকেজিং ডেটা লিখুন" },

  { code: "payment.read", nameEn: "View payments", nameBn: "পেমেন্ট দেখুন" },
  { code: "payment.write", nameEn: "Record payments", nameBn: "পেমেন্ট লিখুন" },

  { code: "report.read", nameEn: "View reports", nameBn: "রিপোর্ট দেখুন" },
  { code: "report.export", nameEn: "Export reports", nameBn: "রিপোর্ট এক্সপোর্ট" },
  { code: "data.correct", nameEn: "Correct saved data (admin)", nameBn: "সেভ করা ডেটা সংশোধন (অ্যাডমিন)" },
];

// ---------------------------------------------------------------------------
// Role matrix (PLAN §6). register.read (agent_handler) and report.export are
// per-user admin decisions - NOT granted by default; granted via UserPermission.
// ---------------------------------------------------------------------------
const ROLE_MATRIX: Record<string, string[]> = {
  admin: PERMISSIONS.map((p) => p.code), // everything
  agent_handler: [
    "stock.read",
    "stock.write",
    "production.batch_write",
    "recipe.read",
    "agent.read",
    "agent.manage",
    "agent.dispatch_write",
    "agent.settlement_write",
    "packaging.read",
    "payment.read",
    "payment.write",
    "report.read",
    // no register.read, no report.export - admin toggles per user
  ],
  packaging: [
    "stock.read",
    "recipe.read",
    "register.read",
    "agent.read",
    "packaging.read",
    "packaging.entry",
    "payment.read",
    "payment.write",
    "report.read",
    // no report.export - admin toggles per user
  ],
  register_entry: [
    "stock.read",
    "recipe.read",
    "register.read",
    "agent.read",
    "packaging.read",
    "register.entry",
    "register.close",
    "payment.read",
    "payment.write",
    "report.read",
    // no report.export - admin toggles per user
  ],
  viewer: [
    "stock.read",
    "recipe.read",
    "register.read",
    "agent.read",
    "packaging.read",
    "payment.read",
    "report.read",
    // read-only; no report.export by default
  ],
};

const ROLE_NAMES: Record<string, { nameEn: string; nameBn: string }> = {
  admin: { nameEn: "Admin", nameBn: "অ্যাডমিন" },
  agent_handler: { nameEn: "Agent handler", nameBn: "এজেন্ট হ্যান্ডলার" },
  packaging: { nameEn: "Packaging", nameBn: "প্যাকেজিং" },
  register_entry: { nameEn: "Register entry", nameBn: "রেজিস্টার এন্ট্রি" },
  viewer: { nameEn: "Read-only", nameBn: "শুধু পড়া" },
};

const UOMS = [
  { code: "gram", nameEn: "Gram", nameBn: "গ্রাম", kind: "weight" as const },
  { code: "pic", nameEn: "Pic", nameBn: "পিস", kind: "count" as const },
  { code: "packet", nameEn: "Packet", nameBn: "প্যাকেট", kind: "packaging" as const },
  { code: "bag", nameEn: "Bag", nameBn: "বস্তা", kind: "packaging" as const },
  { code: "piece", nameEn: "Piece", nameBn: "টুকরো", kind: "count" as const },
];

async function main() {
  // 1. Permissions
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { nameBn: p.nameBn, nameEn: p.nameEn },
      create: p,
    });
  }
  console.log(`permissions: ${PERMISSIONS.length}`);

  // 2. Roles + role_permissions
  for (const [code, permCodes] of Object.entries(ROLE_MATRIX)) {
    const names = ROLE_NAMES[code];
    const role = await prisma.role.upsert({
      where: { code },
      update: { nameBn: names.nameBn, nameEn: names.nameEn },
      create: { code, nameBn: names.nameBn, nameEn: names.nameEn },
    });
    const perms = await prisma.permission.findMany({
      where: { code: { in: permCodes } },
      select: { id: true },
    });
    for (const perm of perms) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
    console.log(`role ${code}: ${perms.length} permissions`);
  }

  // 3. Default UoMs
  for (const u of UOMS) {
    await prisma.uom.upsert({
      where: { code: u.code },
      update: {},
      create: u,
    });
  }
  console.log(`uom: ${UOMS.length}`);

  // 4. Singleton settings
  await prisma.appSetting.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
  });
  console.log("app settings: singleton");

  // 5. First admin (only when no users exist)
  const userCount = await prisma.user.count();
  if (userCount === 0) {
    const email = process.env.ADMIN_EMAIL?.trim() || "admin@grameenbiri.local";
    const password = process.env.ADMIN_PASSWORD?.trim() || "admin12345";
    const hash = await bcrypt.hash(password, 12);
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: "admin" } });
    const user = await prisma.user.create({
      data: {
        email,
        name: "Admin",
        passwordHash: hash,
        isSuperadmin: true,
        locale: "bn",
        roles: { create: [{ roleId: adminRole.id }] },
      },
    });
    console.log(`admin created: ${email} (password from ADMIN_PASSWORD env or default)`);
    console.log(`  -> change it before sharing: ${user.id}`);
  } else {
    console.log(`users exist (${userCount}) - admin bootstrap skipped`);
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
