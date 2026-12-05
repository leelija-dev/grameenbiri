// One-off: post-login must return to the originally requested page, in the right locale.
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3003";
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
);

const CASES = [
  { start: "/bn/stock", expect: /\/stock$/ },
  { start: "/en/stock/movements", expect: /\/en\/stock\/movements$/ },
  { start: "/bn/admin/users", expect: /\/admin\/users$/ },
];

const VERBOSE = process.env.VERBOSE === "1";

for (const c of CASES) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  if (VERBOSE) {
    page.on("response", (r) => {
      const s = r.status();
      if (s >= 300 && s < 400) console.log(`   RESP ${s} ${r.url().replace(BASE, "")} -> ${r.headers()["location"] ?? ""}`);
    });
  }
  await page.goto(`${BASE}${c.start}`, { waitUntil: "networkidle" });
  const afterGate = page.url();
  await page.fill('input[name="identifier"]', "admin@grameenbiri.local");
  await page.fill('input[type="password"]', "admin12345");
  await page.click('button[type="submit"]');
  // Leave /login first, then let any second hop (locale canonicalisation
  // /bn/x -> /x) settle.
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 15000 }).catch(() => {});
  let final = page.url();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(400);
    const next = page.url();
    if (next === final) break;
    final = next;
  }
  await page.waitForLoadState("networkidle").catch(() => {});
  final = page.url();
  const lang = await page.evaluate(() => document.documentElement.lang);
  const ok = c.expect.test(final);
  console.log(`${ok ? "ok  " : "FAIL"} ${c.start.padEnd(22)} gate=${afterGate.replace(BASE, "")} -> final=${final.replace(BASE, "")} lang=${lang}`);
  await ctx.close();
}
await browser.close();
