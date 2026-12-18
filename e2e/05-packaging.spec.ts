import { expect, test, type Page } from "@playwright/test";

import { ADMIN, IDS, goto, login } from "./helpers";

// Journey 7: the stock split (2026-12-17).
//
//   Packaging entry  = MONEY + COUNTS ONLY (it never moves stock)
//   Agent Biri       = biri_received IN  -> assign to_packaging OUT
//   Packaged Product = from_packaging IN (and the assignment flips to done)
//
// The three steps are three journeys' worth of assertions in one file,
// because the pipeline only means something end to end.

/** Bengali-digit quantity out of a stock row ("...E2E-WH ৯,৯৪০ gram..."). */
async function balanceOf(page: Page, itemCode: string): Promise<number> {
  // `.first()`: each stock menu renders its balances section BEFORE its
  // movement ledger, and both name the same items - so the first match is
  // the balance row.
  const row = page.locator("tr:visible, li:visible").filter({ hasText: itemCode }).first();
  const text = await row.innerText();
  const match = text.match(/([০-৯,]+)\s*gram/);
  if (!match) throw new Error(`no quantity in the ${itemCode} row: ${text}`);
  return Number(
    match[1].replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/,/g, ""),
  );
}

test("a packaging entry is money and counts only - it never moves stock", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  await goto(page, "/stock/raw");
  const tobaccoBefore = await balanceOf(page, "E2E-TOBACCO");

  await goto(page, "/packaging");
  await page.getByRole("button", { name: "নতুন প্যাকেজিং এন্ট্রি" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#pk-date").fill("2026-11-01");
  await dialog.locator("#pk-work").fill("500");
  await dialog.locator("#pk-pay").fill("200");

  // The source-biri lines and the output warehouse are GONE: the OUT lives
  // on an assignment and the IN on a batch receipt now.
  await expect(dialog.locator('select[name="src_item_0"]')).toHaveCount(0);
  await expect(dialog.locator("#pk-out-wh")).toHaveCount(0);

  await dialog.getByRole("button", { name: "নতুন প্যাকেজিং এন্ট্রি" }).click();
  await expect(page.getByText("এন্ট্রি সেভ হয়েছে।")).toBeVisible();

  // Below md the row renders as a card, so assert on the values as text
  // rather than by cell index - a card has no `td` to index into.
  const row = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "2026-11-01" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("2026-11-01");
  await expect(row).toContainText("₹৩০০"); // 0 + 500 − 200

  // No "what moved" column anymore, and nothing moved: the register row
  // must not name any stock item at all.
  await expect(row).not.toContainText("E2E-TOBACCO");
  await expect(row).not.toContainText("-৯০");

  // The warehouse agrees: tobacco is untouched by the entry.
  await goto(page, "/stock/raw");
  expect(await balanceOf(page, "E2E-TOBACCO")).toBe(tobaccoBefore);
});

test("biri is received, assigned to a packer, then the batch comes back", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // --- 1. Agent Biri: receive finished biri from a field agent ------------
  await goto(page, "/stock/agent-biri");
  const biriBefore = await balanceOf(page, "E2E-BIRI");

  await page.locator('form:has(#ab-recv-qty) select[name="stockItemId"]').selectOption(IDS.biri);
  await page.locator('form:has(#ab-recv-qty) select[name="warehouseId"]').selectOption(IDS.wh);
  await page.locator("#ab-recv-qty").fill("90");
  await page.locator("#ab-recv-agent").fill("E2E-AG-1");
  await page.locator('form:has(#ab-recv-qty) button[type="submit"]').click();
  await expect(page.getByText("বিডি গ্রহণ করা হয়েছে।")).toBeVisible();

  expect(await balanceOf(page, "E2E-BIRI")).toBe(biriBefore + 90);

  // --- 2. ...and hand it to the packaging agent (leaves the warehouse) ----
  await page.locator('form:has(#ab-as-qty) select[name="packagingAgentId"]').selectOption(IDS.packager);
  await page.locator('form:has(#ab-as-qty) select[name="stockItemId"]').selectOption(IDS.biri);
  await page.locator('form:has(#ab-as-qty) select[name="warehouseId"]').selectOption(IDS.wh);
  await page.locator("#ab-as-qty").fill("90");
  await page.locator('form:has(#ab-as-qty) button[type="submit"]').click();
  await expect(page.getByText("বিডি প্যাকেজিং এজেন্টকে দেওয়া হয়েছে।")).toBeVisible();

  expect(await balanceOf(page, "E2E-BIRI")).toBe(biriBefore);

  // The assignment is on the page and OPEN, and it names the packer.
  const assignment = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "E2E-PK-1" })
    .first();
  await expect(assignment).toBeVisible();
  await expect(assignment).toContainText("E2E-BIRI");
  await expect(assignment).toContainText("খোলা");

  // --- 3. Packaged Product: the batch comes back from the packer ----------
  await goto(page, "/stock/packaged");
  const packetBefore = await balanceOf(page, "E2E-PACKET");

  await page.locator('form:has(#bp-qty) input[name="entryDate"]').fill("2026-11-02");
  await page.locator('form:has(#bp-qty) input[name="batchNo"]').fill("B-E2E-001");
  await page.locator('form:has(#bp-qty) select[name="stockItemId"]').selectOption(IDS.packet);
  await page.locator('form:has(#bp-qty) select[name="warehouseId"]').selectOption(IDS.wh);
  await page.locator("#bp-qty").fill("90");
  await page.locator('form:has(#bp-qty) select[name="packagingAgentId"]').selectOption(IDS.packager);
  // Fulfil the open assignment in the same transaction.
  const against = page.locator('form:has(#bp-qty) select[name="assignmentId"]');
  await expect(against.locator("option")).not.toHaveCount(1); // the placeholder + ≥1 open
  await against.selectOption({ index: 1 });
  await page.locator('form:has(#bp-qty) button[type="submit"]').click();
  await expect(page.getByText("ব্যাচ গ্রহণ করা হয়েছে।")).toBeVisible();

  expect(await balanceOf(page, "E2E-PACKET")).toBe(packetBefore + 90);

  // The receipt row shows what it moved: +90 E2E-PACKET.
  const receipt = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "B-E2E-001" })
    .first();
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("E2E-PACKET");
  await expect(receipt).toContainText("৯০");

  // ...and the assignment it fulfils is no longer open.
  await goto(page, "/stock/agent-biri");
  const done = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "E2E-PK-1" })
    .first();
  await expect(done).toContainText("সম্পন্ন");
});
