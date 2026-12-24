import { expect, test } from "@playwright/test";

import { ADMIN, IDS, balanceOf, goto, login } from "./helpers";

// Journey 5: recipe -> batch -> balances stay atomic, and an oversized batch
// is refused before anything is written.

test("create a recipe (active on create), run a batch, block an oversized one", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await goto(page, "/stock/recipes");

  // --- create -------------------------------------------------------------
  await page.getByRole("button", { name: "রেসিপি তৈরি" }).click();
  const create = page.getByRole("dialog");
  // No code field: the dialog collects names only and the server mints the
  // next free RCP-### (client request 2026-12-22).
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

  // --- active on create: no activation hop (client call 2026-12-24) -----
  await expect(page.getByRole("button", { name: "সক্রিয় করুন" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "সংরক্ষণ করুন" })).toBeVisible();

  // Read the balances BEFORE the batch: earlier journeys hand material to
  // agents now, so only the delta proves this batch moved what it should.
  await goto(page, "/stock/raw");
  const tobaccoBefore = await balanceOf(page, "E2E-TOBACCO");
  const leafBefore = await balanceOf(page, "E2E-LEAF");
  const blendBefore = await balanceOf(page, "E2E-BLEND");

  // --- batch: 100 out = 60 g tobacco + 40 g leaf --------------------------
  // run-batch moved to the Raw Material → Blend tab (2026-12-18).
  await goto(page, "/stock/raw?tab=blend");
  await page.getByRole("button", { name: "ব্যাচ চালান" }).first().click();
  const batch = page.getByRole("dialog");
  // The recipe's code is generated (RCP-###), so match the shape instead of
  // a chosen string - this dialog titles itself with the recipe's code.
  await expect(batch).toContainText(/ব্যাচ চালান — RCP-\d{3,}/);
  await batch.locator('select[name="warehouseId"]').selectOption(IDS.wh);
  await batch.locator('input[name="outputQty"]').fill("100");
  await batch.locator('input[name="lossQty"]').fill("0");
  await batch.getByRole("button", { name: "ব্যাচ চালান" }).click();
  await expect(page.getByText("ব্যাচ তৈরি হয়েছে।")).toBeVisible();

  // --- balances moved atomically -----------------------------------------
  await goto(page, "/stock");
  expect(await balanceOf(page, "E2E-TOBACCO")).toBe(tobaccoBefore - 60);
  expect(await balanceOf(page, "E2E-LEAF")).toBe(leafBefore - 40);
  expect(await balanceOf(page, "E2E-BLEND")).toBe(blendBefore + 100); // output

  // The batch row carries its own movement history in a <details>.
  // `:visible` - below md the table is hidden and the card carries the row.
  await goto(page, "/stock/raw?tab=blend");
  const batchesSection = page.locator('section:has(h2:text("সাম্প্রতিক ব্যাচ"))');
  const history = batchesSection.locator("details:visible").first();
  await history.locator("summary").click();
  await expect(history.getByText("E2E-TOBACCO").first()).toBeVisible();

  // --- an oversized batch is refused (the preview disables the submit) -----
  await goto(page, "/stock/raw?tab=blend");
  await page.getByRole("button", { name: "ব্যাচ চালান" }).first().click();
  const tooBig = page.getByRole("dialog");
  await tooBig.locator('input[name="outputQty"]').fill("100000");
  await expect(tooBig.getByText(/পর্যাপ্ত\s*কাঁচা\s*স্টক\s*নেই/)).toBeVisible();
  await expect(tooBig.getByRole("button", { name: "ব্যাচ চালান" })).toBeDisabled();
});
