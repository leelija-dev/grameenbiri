/**
 * Seed: roles, permission catalog + role matrix (PLAN §6), default UoMs,
 * singleton settings, and the first admin.
 *
 * Run: pnpm exec prisma db seed  (registered in prisma7.config.ts)
 * Idempotent: safe to re-run; existing rows are left untouched. The
 * ADMIN_EMAIL user is created when missing, and its password is re-synced
 * to ADMIN_PASSWORD on every run (env is the source of truth).
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";
import { PERMISSIONS, ROLE_MATRIX, ROLE_NAMES } from "../src/lib/rbac-catalog";

const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ""),
});

// RBAC catalog + role matrix live in src/lib/rbac-catalog.ts so the unit
// tests can pin them down (seed.ts runs main() at import time, which makes
// anything defined here untestable).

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

  // 5. Admin bootstrap - the prod env is the source of truth: the ADMIN_EMAIL
  // user is created when missing, and its password is re-synced to
  // ADMIN_PASSWORD on every run (so a changed env value takes effect on the
  // next seed, and a missing env falls back to the dev default).
  const email = process.env.ADMIN_EMAIL?.trim() || "admin@grameenbiri.local";
  const password = process.env.ADMIN_PASSWORD?.trim() || "admin12345";
  const hash = await bcrypt.hash(password, 12);
  const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: "admin" } });

  const admin = await prisma.user.findFirst({
    where: { email },
    include: { roles: { select: { roleId: true } } },
  });

  if (!admin) {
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
    await prisma.user.update({
      where: { id: admin.id },
      data: { passwordHash: hash },
    });
    // Make sure the admin role link exists (composite PK - upsert is a no-op
    // when it is already there).
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
      update: {},
      create: { userId: admin.id, roleId: adminRole.id },
    });
    console.log(`admin password synced from env: ${email}`);
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
