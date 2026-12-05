/**
 * Creates the two accounts testers use on the LOCAL tester stack
 * (docs/testing.md). Separate from prisma/seed.ts on purpose: the production
 * seed must never create these, and this script must never run against a
 * production database - hence the `_test` name guard below.
 *
 * Run by scripts/tester-stack.ps1, or by hand:
 *   DATABASE_URL=mariadb://.../grameenbiri_test pnpm exec tsx scripts/seed-test-accounts.ts
 */
import "dotenv/config";

import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";

import { PrismaClient } from "../src/generated/prisma/client";

type TestAccount = {
  email: string;
  name: string;
  password: string;
  role: string;
  label: string;
};

export const TEST_ACCOUNTS: TestAccount[] = [
  {
    email: "tester.admin@grameenbiri.local",
    name: "Tester Admin",
    password: "Admin#Test2026",
    role: "admin",
    label: "admin (full access: settings, users, close week, corrections)",
  },
  {
    email: "tester.staff@grameenbiri.local",
    name: "Tester Staff",
    password: "Staff#Test2026",
    role: "register_entry",
    label: "register entry (day-to-day data entry, read-only elsewhere)",
  },
];

/** Last path segment of DATABASE_URL, i.e. the database name. */
function dbNameFrom(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\//, "").split("?")[0];
  } catch {
    return "";
  }
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  const db = dbNameFrom(url);

  // Refuse to touch anything that is not explicitly a test database.
  if (!db.endsWith("_test") && process.env.ALLOW_TEST_SEED !== "1") {
    console.error(
      `REFUSING: database "${db || "(unparseable)"}" does not end in _test.\n` +
        `These accounts are for local testing only. Set ALLOW_TEST_SEED=1 if you really mean it.`,
    );
    process.exit(1);
  }

  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(url) });

  try {
    for (const acct of TEST_ACCOUNTS) {
      const role = await prisma.role.findUnique({ where: { code: acct.role } });
      if (!role) {
        throw new Error(`role "${acct.role}" missing - run prisma db seed first`);
      }

      const passwordHash = await bcrypt.hash(acct.password, 12);
      const user = await prisma.user.upsert({
        where: { email: acct.email },
        update: {
          // Keep the documented password working even if it is changed later.
          passwordHash,
          name: acct.name,
          deletedAt: null,
          isActive: true,
          lockedUntil: null,
          failedLoginCount: 0,
        },
        create: {
          email: acct.email,
          name: acct.name,
          passwordHash,
          locale: "bn",
          roles: { create: [{ roleId: role.id }] },
        },
      });

      // Ensure the role is present (upsert's create path already did it).
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });

      console.log(`ok  ${acct.email}  (${acct.label})`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
