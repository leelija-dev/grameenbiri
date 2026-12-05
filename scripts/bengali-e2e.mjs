// One-off E2E: submit a stock movement whose qty is typed in Bengali digits.
// The server must parse ৭ = 7 (parseNum), not NaN.
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3003";
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
);
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();

const errors = [];
page.on("response", (r) => {
  if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`);
});
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(`${BASE}/bn/login`, { waitUntil: "networkidle" });
await page.fill('input[name="identifier"]', "admin@grameenbiri.local");
await page.fill('input[type="password"]', "admin12345");
await page.click('button[type="submit"]');
await page.waitForURL(/dashboard/, { timeout: 15000 });

await page.goto(`${BASE}/bn/stock/movements`, { waitUntil: "networkidle" });

// Balance BEFORE for the first item shown on the stock page.
const before = await page.evaluate(() => {
  const row = document.querySelector("tbody tr");
  return row ? row.textContent : null;
});
console.log("first row before:", before?.slice(0, 90));

// Fill: kind=purchase (in), item/warehouse default, qty in BENGALI digits.
await page.selectOption("#mv-kind", "purchase");
await page.fill("#mv-date", "2026-12-05");

// Type Bengali ৭ (7) into the qty field the way a user would: keystrokes.
const qty = page.locator('input[name="qty"]').first();
await qty.click();
await qty.fill("");
await page.keyboard.type("৭", { delay: 40 });
const typed = await qty.inputValue();
console.log("qty field after typing:", JSON.stringify(typed), "bengali=", /[০-৯]/.test(typed));

// Target the movement form specifically: the page's FIRST form is the
// header's sign-out form, so a bare button[type=submit] click signs us out.
const submit = page.locator('form:has(input[name="qty"]) button[type="submit"]');
await submit.click();
await page.waitForTimeout(2500);
console.log("url after submit:", page.url());
console.log("h1:", await page.evaluate(() => document.querySelector("h1")?.textContent));
console.log("alerts:", JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('[role="alert"]')).map((a) => a.textContent).filter(Boolean))));
console.log("row count:", await page.evaluate(() => document.querySelectorAll("tbody tr").length));

const after = await page.evaluate(() => {
  const row = document.querySelector("tbody tr");
  return row ? row.textContent : null;
});
console.log("first row after: ", after?.slice(0, 90));
console.log("errors:", errors.length ? errors : "none");

// Confirm the movement was recorded with qty 7 (not 0 / NaN).
const recorded = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll("tbody tr"));
  return rows.slice(0, 3).map((r) => r.textContent?.replace(/\s+/g, " ").slice(0, 120));
});
console.log("recent movements:", JSON.stringify(recorded, null, 1));
await browser.close();
