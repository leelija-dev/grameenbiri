/**
 * Proves the two local stacks are actually isolated (docs/testing.md):
 *
 *   mine     -> http://localhost:3003  database grameenbiri        build .next
 *   testers  -> http://localhost:3005  database grameenbiri_test   build .next-test
 *
 * If a tester account ever works on 3003, or my admin works on 3005, the
 * isolation has regressed and testers could corrupt my fixtures.
 *
 * Requires both stacks to be running:
 *   pnpm exec next start -p 3003
 *   powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1
 *
 * (Wrapped in main() because tsx emits CJS here - package.json has no
 * "type": "module", so top-level await is not allowed.)
 */
import { chromium } from "playwright";

const MINE = process.env.MINE_URL ?? "http://localhost:3003";
const THEIRS = process.env.THEIRS_URL ?? "http://localhost:3005";

type Result = { name: string; pass: boolean; detail?: string };
const results: Result[] = [];

function record(name: string, pass: boolean, detail?: string): void {
  results.push({ name, pass, detail });
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail ? " - " + detail : ""}`);
}

type Page = import("playwright").Page;
type Browser = import("playwright").Browser;
type Context = import("playwright").BrowserContext;

const openContexts: Context[] = [];

/**
 * Fresh context per attempt: reusing one would land on /dashboard (already
 * authenticated) instead of showing the login form.
 */
async function login(
  browser: Browser,
  base: string,
  id: string,
  pw: string,
): Promise<{ url: string; error: boolean; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  openContexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto(`${base}/bn/login`, { waitUntil: "networkidle" });
  await page.fill('input[name="identifier"]', id);
  await page.fill('input[type="password"]', pw);
  await page.click('form:has(input[name="identifier"]) button[type="submit"]');
  // Success -> /dashboard; failure -> stays on /login with an error.
  await page.waitForTimeout(3000);
  const url = page.url();
  const error = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll('[role="alert"]')).some((a) => a.textContent?.trim()),
    )
    .catch(() => false);
  return { url, error, page };
}

/** Rows on the movements page - a quick data fingerprint per database. */
async function movementCount(page: Page, base: string): Promise<number> {
  await page.goto(`${base}/bn/stock/movements`, { waitUntil: "networkidle" });
  return page.evaluate(() => document.querySelectorAll("tbody tr").length);
}

async function main(): Promise<void> {
  const browser = await chromium.launch(
    process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
  );

  try {
    // 1. Health on both.
    for (const [label, base] of [
      ["mine", MINE],
      ["theirs", THEIRS],
    ] as const) {
      const r = await fetch(`${base}/health?deep=1`);
      record(`${label} stack healthy (${base})`, r.ok, `HTTP ${r.status}`);
    }

    // 2. Tester accounts work on THEIR stack.
    const a = await login(browser, THEIRS, "tester.admin@grameenbiri.local", "Admin#Test2026");
    record("tester.admin can log in on :3005", a.url.includes("/dashboard"), a.url.replace(THEIRS, ""));

    const b = await login(browser, THEIRS, "tester.staff@grameenbiri.local", "Staff#Test2026");
    record("tester.staff can log in on :3005", b.url.includes("/dashboard"), b.url.replace(THEIRS, ""));

    // 3. ...and must NOT work on MY stack (different database).
    const c = await login(browser, MINE, "tester.admin@grameenbiri.local", "Admin#Test2026");
    record(
      "tester.admin is REJECTED on :3003 (separate DB)",
      !c.url.includes("/dashboard"),
      c.url.replace(MINE, ""),
    );

    // 4. My admin still works on my stack, and not theirs.
    const d = await login(browser, MINE, "admin@grameenbiri.local", "admin12345");
    record("admin can log in on :3003", d.url.includes("/dashboard"), d.url.replace(MINE, ""));

    const e = await login(browser, THEIRS, "admin@grameenbiri.local", "admin12345");
    record(
      "admin is REJECTED on :3005 (separate DB)",
      !e.url.includes("/dashboard"),
      e.url.replace(THEIRS, ""),
    );

    // 5. Data fingerprints differ: my DB has accumulated test movements, the
    //    tester DB was seeded fresh. Uses the pages that are still logged in.
    const mineRows = await movementCount(d.page, MINE);
    const theirRows = await movementCount(a.page, THEIRS);
    record(
      "databases hold different data",
      mineRows !== theirRows,
      `:3003=${mineRows} rows, :3005=${theirRows} rows`,
    );
  } finally {
    await Promise.all(openContexts.map((c) => c.close().catch(() => undefined)));
    await browser.close();
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
