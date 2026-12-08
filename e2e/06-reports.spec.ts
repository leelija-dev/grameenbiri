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
  const ready = page.getByText("প্রস্তুত", { exact: true });
  await expect(ready).toBeVisible({ timeout: 30_000 });

  const link = page.locator('a[href^="/reports/download/"]').first();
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
