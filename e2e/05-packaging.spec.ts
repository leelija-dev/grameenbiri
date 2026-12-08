import { expect, test } from "@playwright/test";

import { ADMIN, goto, login } from "./helpers";

// Journey 7: packaging totals - Total Pic is the 4 brand columns, Balance is
// the running prev + work − pay.

test("a packaging entry computes Total Pic and the running Balance", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await goto(page, "/packaging");

  await page.getByRole("button", { name: "নতুন প্যাকেজিং এন্ট্রি" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#pk-date").fill("2026-11-01");
  await dialog.locator("#pk-bindu").fill("10");
  await dialog.locator("#pk-gram").fill("20");
  await dialog.locator("#pk-filter").fill("5");
  await dialog.locator("#pk-other").fill("5");
  await dialog.locator("#pk-work").fill("500");
  await dialog.locator("#pk-pay").fill("200");
  await dialog.getByRole("button", { name: "নতুন প্যাকেজিং এন্ট্রি" }).click();
  await expect(page.getByText("এন্ট্রি সেভ হয়েছে।")).toBeVisible();

  const row = page.locator("tbody tr", { hasText: "2026-11-01" });
  await expect(row).toBeVisible();
  const cells = row.locator("td");
  await expect(cells.nth(0)).toHaveText("2026-11-01");
  await expect(cells.nth(5)).toHaveText("৪০"); // 10 + 20 + 5 + 5 (bag excluded)
  await expect(cells.nth(10)).toHaveText("৳৩০০"); // 0 + 500 − 200
});
