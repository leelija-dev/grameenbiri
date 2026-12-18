import { expect, test } from "@playwright/test";

import { ADMIN, goto, login } from "./helpers";

// Journey 10: the PRODUCT default is English (routing.defaultLocale = "en"),
// but this environment seeds AppSetting.defaultLocale = "bn" (see
// scripts/seed-e2e-fixtures.ts). A bare url resolves to the platform default,
// and `localePrefix: "as-needed"` keeps the DEFAULT locale bare - whichever
// one that happens to be - so /stock renders Bengali and /en/stock is the
// prefixed one.

test("a bare url renders the platform default, Bengali digits included", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  await goto(page, "/stock");
  // /stock redirects to the Raw Material menu - still a stock read page.
  // `exact`: the balances h2 ("Raw material balances") contains the h1's text.
  await expect(page.locator("html")).toHaveAttribute("lang", /^bn/);
  await expect(page.getByRole("heading", { name: "কাঁচা মাল", exact: true })).toBeVisible();
  await expect(page.locator("body")).toContainText("পরিমাণ"); // colQuantity
  await expect(page.locator("body")).toContainText(/[০-৯]/); // Bengali digits in the balances
});

test("the English locale switches labels and digits", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  await page.goto("/en/stock");
  // `en` IS the routing default now, so `as-needed` canonicalises the prefix
  // away - the bare url renders English because the visit recorded the pick.
  await expect(page).toHaveURL(/\/stock/);
  await expect(page).not.toHaveURL(/\/bn\//);
  await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
  // `exact`: the balances h2 ("Raw material balances") contains the h1's text.
  await expect(page.getByRole("heading", { name: "Raw material", exact: true })).toBeVisible();
  await expect(page.locator("body")).toContainText("Quantity");
  await expect(page.locator("body")).not.toContainText(/[০-৯]/); // no Bengali digits left
});

test("changing the default language applies on the next page load", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // THE REGRESSION: the setting used to take up to a minute to show (stale
  // proxy cache) and, once a url carried a prefix, the old language stayed
  // put no matter how often the page was refreshed.
  //
  // The restore runs in `finally`: leaving the platform default on "en" would
  // render EVERY later suite in English, turning one assertion failure into a
  // cascade of unrelated ones (Bengali button names stop matching).
  try {
    await goto(page, "/admin/settings");
    await page.locator("#defaultLocale").selectOption("en");
    await page.locator('form:has(#defaultLocale) button[type="submit"]').click();
    await expect(page).toHaveURL(/msg=1/);

    // A BARE url follows the setting at once: no /en/ prefix, no waiting.
    await goto(page, "/stock");
    await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
    await expect(page.getByRole("heading", { name: "Raw material", exact: true })).toBeVisible();
  } finally {
    // ...and back again in the same session - saving the default resets the
    // saver's own remembered pick, so they see what they just saved.
    await goto(page, "/admin/settings");
    await page.locator("#defaultLocale").selectOption("bn");
    await page.locator('form:has(#defaultLocale) button[type="submit"]').click();
    await expect(page).toHaveURL(/msg=1/);

    await goto(page, "/stock");
    await expect(page.locator("html")).toHaveAttribute("lang", /^bn/);
    await expect(page.getByRole("heading", { name: "কাঁচা মাল", exact: true })).toBeVisible();
  }
});
