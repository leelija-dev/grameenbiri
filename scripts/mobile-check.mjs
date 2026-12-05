// One-off P8 check: horizontal-overflow + tap-target audit at phone width.
// Usage: node scripts/mobile-check.mjs   (needs `next start` on :3003)
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3003";
const PAGES = [
  "/bn/dashboard",
  "/bn/registers",
  "/bn/stock",
  "/bn/stock/movements",
  "/bn/stock/recipes",
  "/bn/packaging",
  "/bn/payments",
  "/bn/reports",
  "/bn/agents",
  "/bn/admin/users",
  "/bn/admin/audit",
  "/bn/admin/settings",
  "/bn/registers/cmx8rfo290002lotypcmvvhi0/cmx8rlav30000dwtypj572bnp",
];

const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
);
const ctx = await browser.newContext({
  viewport: { width: 375, height: 812 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
});
const page = await ctx.newPage();

// Log in once.
await page.goto(`${BASE}/bn/login`, { waitUntil: "networkidle" });
await page.fill('input[name="identifier"]', "admin@grameenbiri.local");
await page.fill('input[type="password"]', "admin12345");
await page.click('button[type="submit"]');
await page.waitForURL(/dashboard/, { timeout: 15000 });

const results = [];
for (const path of PAGES) {
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const sw = document.documentElement.scrollWidth;
    const offenders = Array.from(document.querySelectorAll("body *"))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.right > vw + 2 && rect.width > 0 && !el.closest('[class*="overflow-x"]');
      })
      .slice(0, 4)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 45)} r=${Math.round(el.getBoundingClientRect().right)}`);
    // Tap targets: interactive elements under 32px tall (WCAG 2.5.8 AAA-ish sanity).
    const small = Array.from(document.querySelectorAll("a, button, input, select, [role=button]"))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.height < 24;
      })
      .slice(0, 4)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 30)} h=${Math.round(el.getBoundingClientRect().height)}`);
    const aside = document.querySelector("aside");
    return {
      vw,
      sw,
      overflow: sw > vw + 2,
      offenders,
      small,
      hamburger: !!Array.from(document.querySelectorAll("button")).find(
        (b) => (b.getAttribute("aria-label") || "").toLowerCase().includes("nav"),
      ),
      asideW: aside ? Math.round(aside.getBoundingClientRect().width) : null,
      tablesScrollable: Array.from(document.querySelectorAll("table")).every((t) => {
        let p = t.parentElement;
        while (p) {
          if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true;
          p = p.parentElement;
        }
        return false;
      }),
    };
  });
  results.push({ path, ...r });
}

let fail = 0;
for (const r of results) {
  const bad = r.overflow || r.offenders.length > 0;
  if (bad) fail++;
  console.log(
    `${bad ? "FAIL" : "ok  "} ${r.path.padEnd(60)} vw=${r.vw} sw=${r.sw}` +
      ` hamburger=${r.hamburger} aside=${r.asideW} tablesScroll=${r.tablesScrollable}` +
      (r.offenders.length ? `\n      offenders: ${r.offenders.join(" | ")}` : "") +
      (r.small.length ? `\n      small targets: ${r.small.join(" | ")}` : ""),
  );
}
console.log(`\n${results.length - fail}/${results.length} pages have no horizontal overflow`);
await browser.close();
process.exit(fail > 0 ? 1 : 0);
