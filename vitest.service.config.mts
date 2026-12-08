import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * The FULL suite: unit tests + service tests, against a real MariaDB.
 *
 *   pnpm test          unit only, no database needed (fast feedback)
 *   pnpm test:service  ensure db + run EVERYTHING (this config)
 *   pnpm coverage      same, with coverage - this is the number PLAN §9 gates
 *
 * Why one config for both: `src/server/` coverage only adds up if unit tests
 * (uom.ts, formulas.ts) and service tests (payments, records, ...) are counted
 * in the same run. Two separate runs produce two partial numbers that neither
 * matches the 85% bar.
 *
 * Why a real database: the guarantees under test - append-only triggers,
 * transaction rollback, the atomic conditional-UPDATE that prevents overselling
 * - are database behaviour. A mocked Prisma client would pass while the SQL
 * was wrong.
 *
 * `fileParallelism: false` because every service test file shares one
 * database and the same fixed fixture ids (test/service-fixtures.ts).
 */
const rootDir = import.meta.dirname;

const SERVICE_URL =
  process.env.SERVICE_DATABASE_URL ??
  "mysql://grameenbiri:grameenbiri-dev-pw@127.0.0.1:3307/grameenbiri_service_test";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    globals: true,
    setupFiles: [path.resolve(rootDir, "vitest.setup.ts")],
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["e2e/**", "node_modules/**", ".next/**", ".next-test/**"],
    // Injected before any test module is imported, so src/lib/db.ts (which
    // reads DATABASE_URL at module load) connects to the service database.
    env: { DATABASE_URL: SERVICE_URL },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // next-auth and next-intl both import `next/server` bare, which Node's ESM
    // resolver rejects (next/package.json has no such subpath export).
    // Inlining them lets Vite apply the alias below instead.
    server: { deps: { inline: [/next-auth/, /@auth/, /next-intl/] } },
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/generated/**",
        "**/*.test.{ts,tsx}",
        // React entry points with no logic of their own.
        "src/app/**/layout.tsx",
        "src/app/**/page.tsx",
        "src/app/**/not-found.tsx",
        "src/components/index.ts",
        "src/types/**",
      ],
    },
  },
  resolve: {
    alias: [
      // Exact match only: `next-intl/server` must keep resolving normally.
      { find: /^next-intl$/, replacement: path.resolve(rootDir, "vitest.next-intl-mock.ts") },
      // next/package.json has no "./server" subpath export, so Node's ESM
      // resolver cannot load `next/server` (bundlers can, which is why the app
      // itself works). next-auth's env.js imports it, which broke every test
      // that loaded src/lib/auth.ts.
      { find: /^next\/server$/, replacement: path.resolve(rootDir, "node_modules/next/server.js") },
      // Marker package; not installed (Next ships its own) and pointless here.
      { find: "server-only", replacement: path.resolve(rootDir, "test/server-only-stub.ts") },
      { find: "@test/", replacement: path.resolve(rootDir, "test") + "/" },
      { find: "@", replacement: path.resolve(rootDir, "src") },
    ],
  },
});
