import { expect, test } from "@playwright/test";

import { ADMIN, goto, login } from "./helpers";

// Journey 10: bn is the default locale (Bengali labels + Bengali digits);
// /en switches both. `localePrefix: "as-needed"` keeps Bengali URLs bare.

test("Bengali is the default locale and renders Bengali digits", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  await goto(page, "/stock");
  await expect(page.locator("html")).toHaveAttribute("lang", /^bn/);
  await expect(page.getByRole("heading", { name: "স্টক" })).toBeVisible();
  await expect(page.locator("body")).toContainText("পরিমাণ"); // colQuantity
  await expect(page.locator("body")).toContainText(/[০-৯]/); // Bengali digits in the balances
});

test("the English locale switches labels and digits", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  await page.goto("/en/stock");
  await expect(page).toHaveURL(/\/en\/stock/);
  await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
  await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();
  await expect(page.locator("body")).toContainText("Quantity");
  await expect(page.locator("body")).not.toContainText(/[০-৯]/); // no Bengali digits left
});
