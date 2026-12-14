import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright runs ONE server against the isolated E2E stack
 * (scripts/e2e-stack.ps1 -> :3004 / grameenbiri_e2e / .next-e2e).
 *
 * The journeys write irreversible data (final-save, week close, batches,
 * dispatches, settlements), so everything runs SERIALLY against a PRISTINE
 * database: workers = 1, fullyParallel = false, and the webServer command
 * drops + re-seeds the database before starting.
 *
 * The mobile project cannot reuse that database (the desktop run has already
 * written to it), which is why `pnpm test:e2e:mobile` does its own -Fresh.
 */
const PORT = 3004;
const BASE_URL = `http://localhost:${PORT}`;

// E2E_KEEP_DB=1 -> the caller already ran `-Fresh`; just start the server.
const fresh = process.env.E2E_KEEP_DB !== "1";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    locale: "bn-BD",
    timezoneId: "Asia/Dhaka",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"] },
    },
    {
      // The reported device (Samsung Galaxy A55) is 360 CSS px - 52px
      // narrower than the Pixel 7 profile, and that gap is wide enough to
      // hide a content blow-out: the recipe ratio row overflowed its dialog
      // by 46px at 360 while fitting comfortably at 412. Runs only the modal
      // audit, at the end (data from the journeys above is already there),
      // so the suites stay the same length.
      name: "mobile-narrow",
      use: { ...devices["Pixel 7"], viewport: { width: 360, height: 800 } },
      testMatch: /11-modals\.spec\.ts/,
    },
  ],
  webServer: {
    command: `powershell -ExecutionPolicy Bypass -File scripts/e2e-stack.ps1${fresh ? " -Fresh -Keep" : ""}`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 600_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
