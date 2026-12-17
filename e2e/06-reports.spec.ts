import { expect, test } from "@playwright/test";

import { ADMIN, goto, login } from "./helpers";

// Journey 8: report job -> download.

test("queues a report and serves the generated file", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await goto(page, "/reports");

  await page.locator("#rp-key").selectOption("stock_balances");
  await page.getByRole("button", { name: "রিপোর্ট তৈরি" }).click();
  await expect(page.getByText("রিপোর্ট কিউতে")).toBeVisible();

  // The action drains the queue inline, so poll for the finished row.
  // Scope to the row: below md the job renders as a card too, so the status
  // badge and the download link exist twice in the DOM (table + card) and an
  // unscoped getByText trips Playwright's strict mode. `:visible` picks the
  // table at md+ and the card below it.
  const row = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "স্টক ব্যালান্স" });
  await expect(row).toBeVisible();
  await expect(row.getByText("প্রস্তুত", { exact: true })).toBeVisible({ timeout: 30_000 });

  // The href is locale-prefixed (/bn/reports/download/...) once the compile
  // time default locale is not the rendered one, so match on the path only.
  const link = row.locator('a[href*="/reports/download/"]');
  await expect(link).toBeVisible();
  await expect(link).toHaveText(/ডাউনলোড/);

  // Clicking would trigger a browser download (Content-Disposition), which is
  // flaky to assert across headed/headless; fetching with the same session
  // cookie proves the file is actually served to an authorised user.
  const href = await link.getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.ok()).toBeTruthy();
  expect((await res.body()).length).toBeGreaterThan(0);
});
