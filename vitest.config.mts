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
    exclude: ["e2e/**", "node_modules/**", ".next/**"],
  },
  resolve: {
    alias: [
      // Exact match only: `next-intl/server` must keep resolving normally.
      { find: /^next-intl$/, replacement: path.resolve(rootDir, "vitest.next-intl-mock.ts") },
      { find: "@", replacement: path.resolve(rootDir, "src") },
    ],
  },
});
