/**
 * Creates and migrates the database that SERVICE tests run against.
 *
 * Why a third database (PLAN §9 needs >=85% coverage of src/server/, and
 * mocked Prisma cannot prove the append-only triggers, transaction rollback or
 * the atomic conditional-UPDATE the plan depends on):
 *
 *   grameenbiri              my working data        (port 3003)
 *   grameenbiri_test         testers' data          (port 3005)
 *   grameenbiri_service_test thrown away by tests   (no server)
 *
 * Idempotent: safe to run before every `vitest --config vitest.service.config.mts`.
 *
 * Env:
 *   SERVICE_DB_ADMIN_URL  admin connection (default: local docker root)
 *   SERVICE_DATABASE_URL  target database   (default: grameenbiri_service_test)
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

import { PrismaMariaDb } from "@prisma/adapter-mariadb";

import { PrismaClient } from "../src/generated/prisma/client";

const ADMIN_URL =
  process.env.SERVICE_DB_ADMIN_URL ??
  "mysql://root:grameenbiri-root-dev@127.0.0.1:3307/mysql";

const SERVICE_URL =
  process.env.SERVICE_DATABASE_URL ??
  "mysql://grameenbiri:grameenbiri-dev-pw@127.0.0.1:3307/grameenbiri_service_test";

/** Last path segment of a connection string = database name. */
function dbName(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\//, "").split("?")[0];
  } catch {
    return "";
  }
}

async function main(): Promise<void> {
  const target = dbName(SERVICE_URL);
  if (!target.endsWith("_test")) {
    console.error(`REFUSING: "${target}" does not end in _test`);
    process.exit(1);
  }

  const admin = new PrismaClient({ adapter: new PrismaMariaDb(ADMIN_URL) });
  try {
    // Mirrors the dev container's charset so Bengali seed text round-trips.
    await admin.$executeRawUnsafe(
      `CREATE DATABASE IF NOT EXISTS \`${target}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`,
    );
    console.log(`ok  database ${target}`);
  } finally {
    await admin.$disconnect();
  }

  // Migrations must see SERVICE_DATABASE_URL, not whatever .env holds.
  // Run the CLI through node directly (no shell): spawning a .cmd with
  // shell:true triggers Node's deprecation and needs quoting care on Windows.
  const prismaCli = path.join("node_modules", "prisma", "build", "index.js");
  const res = spawnSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: process.cwd(),
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: SERVICE_URL },
  });
  if (res.status !== 0) {
    console.error("prisma migrate deploy failed");
    process.exit(res.status ?? 1);
  }

  // Seed too: tests need the UoM catalog (gram/bag/packet + conversion edges),
  // the permission catalog and the role matrix that the app assumes exist.
  // Idempotent - re-running against an already-seeded database is a no-op.
  const seed = spawnSync(process.execPath, [prismaCli, "db", "seed"], {
    cwd: process.cwd(),
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: SERVICE_URL },
  });
  if (seed.status !== 0) {
    console.error("prisma db seed failed");
    process.exit(seed.status ?? 1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
