import { expect, test } from "@playwright/test";

import { ADMIN, goto, login } from "./helpers";

// Journey: Stock → Raw Material is five URL-synced tabs (2026-12-18).
//
//   Balance (default) - the raw-side balances; the /stock redirect and the
//                       dashboard low-stock KPI land here, so it MUST stay default.
//   Adjustment        - opening balance / corrections form + its ledger slice
//   Purchase          - receipt form, receipts, per-receipt return
//   Blend             - run a batch, the batch list with Revert
//   Ledger            - the full history behind a filter bar
//
// The server renders exactly one panel per URL and the tab bar is plain
// links, so every tab is shareable and back/forward-safe.

test("the raw material menu splits into five URL-synced tabs", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await goto(page, "/stock/raw");

  // Default tab = Balance, with the heading e2e/03-recipes pins.
  const balanceTab = page.getByRole("tab", { name: "ব্যালেন্স" });
  await expect(balanceTab).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('section:has(h2:text("কাঁচা মালের ব্যালেন্স"))')).toBeVisible();

  // Adjustment: the opening/correction form.
  await page.getByRole("tab", { name: "সংশোধন" }).click();
  await expect(page).toHaveURL(/tab=adjustment/);
  await expect(page.getByRole("heading", { name: "সংশোধন ও প্রারম্ভিক ব্যালেন্স" })).toBeVisible();

  // Purchase: the receipt form (the heading is exact so the receipts list
  // "ক্রয় রসিদসমূহ" cannot satisfy it).
  await page.getByRole("tab", { name: "ক্রয়" }).click();
  await expect(page).toHaveURL(/tab=purchase/);
  await expect(page.getByRole("heading", { name: "ক্রয় রসিদ", exact: true })).toBeVisible();

  // Blend: the batch list (always rendered, even when empty).
  await page.getByRole("tab", { name: "মিশ্রণ" }).click();
  await expect(page).toHaveURL(/tab=blend/);
  await expect(page.getByRole("heading", { name: "সাম্প্রতিক ব্যাচ" })).toBeVisible();

  // Ledger: the filter bar travels with the tab.
  await page.getByRole("tab", { name: "খতিয়ান" }).click();
  await expect(page).toHaveURL(/tab=ledger/);
  await expect(page.locator("#ld-kind")).toBeVisible();

  // Real links: the browser's back button walks the tab history.
  await page.goBack();
  await expect(page).toHaveURL(/tab=blend/);
});
