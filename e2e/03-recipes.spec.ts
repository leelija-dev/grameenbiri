import { expect, test } from "@playwright/test";

import { ADMIN, IDS, goto, login } from "./helpers";

// Journey 5: recipe -> batch -> balances stay atomic, and an oversized batch
// is refused before anything is written.

test("create and activate a recipe, run a batch, block an oversized one", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await goto(page, "/stock/recipes");

  // --- create -------------------------------------------------------------
  await page.getByRole("button", { name: "রেসিপি তৈরি" }).click();
  const create = page.getByRole("dialog");
  await create.locator("#rc-code").fill("E2E-RC1");
  await create.locator("#rc-name-en").fill("E2E Mix");
  await create.locator("#rc-name-bn").fill("ইউটিএস মিশ্রণ");
  await create.locator("#rc-output").selectOption(IDS.blend);
  await create.locator("#rc-yield").fill("98");

  // The dialog starts with one raw row; add a second for the 60/40 split.
  await create.getByRole("button", { name: /কাঁচা\s*পণ্য\s*যোগ/ }).click();
  const raws = create.locator("select[name=rawItem]");
  await expect(raws).toHaveCount(2);
  await raws.nth(0).selectOption(IDS.tobacco);
  await create.locator("input[name=ratio]").nth(0).fill("60");
  await raws.nth(1).selectOption(IDS.leaf);
  await create.locator("input[name=ratio]").nth(1).fill("40");

  await expect(create).toContainText("যোগ: 100%");
  await create.getByRole("button", { name: "তৈরি করুন" }).click();
  await expect(page.getByText("রেসিপি তৈরি হয়েছে।")).toBeVisible();

  // --- activate -----------------------------------------------------------
  await page.getByRole("button", { name: "সক্রিয় করুন" }).click();
  await expect(page.getByText("রেসিপি অবস্থা আপডেট হয়েছে।")).toBeVisible();

  // --- batch: 100 out = 60 g tobacco + 40 g leaf --------------------------
  await page.getByRole("button", { name: "ব্যাচ চালান" }).first().click();
  const batch = page.getByRole("dialog");
  await expect(batch).toContainText("ব্যাচ চালান — E2E-RC1");
  await batch.locator('select[name="warehouseId"]').selectOption(IDS.wh);
  await batch.locator('input[name="outputQty"]').fill("100");
  await batch.locator('input[name="lossQty"]').fill("0");
  await batch.getByRole("button", { name: "ব্যাচ চালান" }).click();
  await expect(page.getByText("ব্যাচ লেখা হয়েছে।")).toBeVisible();

  // --- balances moved atomically -----------------------------------------
  await goto(page, "/stock");
  // Scoped to the balances SECTION: /stock redirects to the Raw Material
  // menu, which also renders a movement ledger naming the same items, so an
  // unscoped filter matches a balance row AND a ledger row (strict mode).
  // `:visible` picks the table at md+ and the mobile card below it, so the
  // same assertion covers both projects.
  const balances = page.locator('section:has(h2:text("কাঁচা মালের ব্যালেন্স"))');
  const tobaccoRow = balances.locator("tr:visible, li:visible").filter({ hasText: "E2E-TOBACCO" });
  const leafRow = balances.locator("tr:visible, li:visible").filter({ hasText: "E2E-LEAF" });
  const blendRow = balances.locator("tr:visible, li:visible").filter({ hasText: "E2E-BLEND" });
  await expect(tobaccoRow).toContainText("৯,৯৪০"); // 10000 − 60
  await expect(leafRow).toContainText("৯,৯৬০"); // 10000 − 40
  await expect(blendRow).toContainText("১০০"); // output

  // --- an oversized batch is refused -------------------------------------
  await goto(page, "/stock/recipes");
  await page.getByRole("button", { name: "ব্যাচ চালান" }).first().click();
  const tooBig = page.getByRole("dialog");
  await tooBig.locator('input[name="outputQty"]').fill("100000");
  await expect(tooBig.getByText(/পর্যাপ্ত\s*কাঁচা\s*স্টক\s*নেই/)).toBeVisible();
  await expect(tooBig.getByRole("button", { name: "ব্যাচ চালান" })).toBeDisabled();
});
