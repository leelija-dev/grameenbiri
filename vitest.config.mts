import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const rootDir = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    globals: true, // required: @testing-library auto-cleanup registers via global afterEach
    setupFiles: [path.resolve(rootDir, "vitest.setup.ts")],
    include: ["src/**/*.test.{ts,tsx}"],
    // Service tests need a real database - they run under
    // vitest.service.config.mts via `pnpm test:service`.
    exclude: ["e2e/**", "node_modules/**", ".next/**", ".next-test/**", "**/*.service.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        // Generated client - not ours to cover.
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
      // Marker package; not installed (Next ships its own) and pointless here.
      { find: "server-only", replacement: path.resolve(rootDir, "test/server-only-stub.ts") },
      // test/ lives outside src, so the "@" alias cannot reach it.
      { find: "@test/", replacement: path.resolve(rootDir, "test") + "/" },
      { find: "@", replacement: path.resolve(rootDir, "src") },
    ],
  },
});
