import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Shared Prisma client (singleton - avoids exhausting MariaDB connections in
 * Next.js dev hot-reload). Prisma 7 requires a driver adapter; we use the
 * MariaDB adapter against Hostinger's MariaDB (prod) or docker-compose (dev).
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ""),
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
