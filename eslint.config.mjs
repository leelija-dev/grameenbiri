import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // Second build output for the local tester stack (docs/testing.md) -
    // compiled chunks, same reason as .next/**.
    ".next-test/**",
    // Third build output for the Playwright E2E stack (e2e/ journeys).
    ".next-e2e/**",
    // Playwright artifacts (also in .gitignore; eslint does not read it).
    "playwright-report/**",
    "test-results/**",
    "blob-report/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
