import { expect, test, type Page } from "@playwright/test";

import { ADMIN, IDS, goto, login } from "./helpers";

// Journey 7: packaging totals - Balance is the running prev + work − pay -
// AND the entry is a stock transaction: the finished biri received from
// agents leaves the warehouse, and the whole draw comes back as packets
// (one IN line: no brand split is recorded yet).

/** Bengali-digit quantity out of a stock row ("...E2E-WH ৯,৯৪০ gram..."). */
async function balanceOf(page: Page, itemCode: string): Promise<number> {
  const row = page.locator("tr:visible, li:visible").filter({ hasText: itemCode }).first();
  const text = await row.innerText();
  const match = text.match(/([০-৯,]+)\s*gram/);
  if (!match) throw new Error(`no quantity in the ${itemCode} row: ${text}`);
  return Number(
    match[1].replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/,/g, ""),
  );
}

test("a packaging entry draws finished biri out and posts it back as packets", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // Baselines first: the assertions at the end are DELTAS, so this journey
  // works whether or not 03-recipes has already produced blend.
  await goto(page, "/stock");
  const tobaccoBefore = await balanceOf(page, "E2E-TOBACCO");
  const blendBefore = await balanceOf(page, "E2E-BLEND");

  await goto(page, "/packaging");
  await page.getByRole("button", { name: "নতুন প্যাকেজিং এন্ট্রি" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#pk-date").fill("2026-11-01");
  await dialog.locator("#pk-work").fill("500");
  await dialog.locator("#pk-pay").fill("200");

  // Stock source: 90 of the finished biri, drawn OUT of the warehouse. The
  // total is the sum of the lines - there is no requirement to match.
  await dialog.locator('select[name="src_item_0"]').selectOption(IDS.tobacco);
  await dialog.locator('select[name="src_wh_0"]').selectOption(IDS.wh);
  await dialog.locator('input[name="src_qty_0"]').fill("90");
  await expect(dialog).toContainText("মোট: ৯০");
  await expect(dialog).toContainText("৯০ × E2E-BLEND"); // what the draw comes back as

  // ...and the whole draw is posted back IN to the output warehouse.
  await dialog.locator("#pk-out-wh").selectOption(IDS.wh);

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

  // The stock half of the same entry: 90 biri out, 90 back in as the packet
  // item, shown against the row so the register and the warehouse can be
  // read together.
  await expect(row).toContainText("-৯০");
  await expect(row).toContainText("E2E-TOBACCO");
  await expect(row).toContainText("+৯০");
  await expect(row).toContainText("E2E-BLEND");

  // ...and in the ledger itself: one OUT line, ONE IN line (no brand split).
  await goto(page, "/stock/movements");
  const outRow = page.locator("tr:visible, li:visible").filter({ hasText: "প্যাকেজিংয়ে" }).first();
  await expect(outRow).toContainText("৯০");
  await expect(outRow).toContainText("E2E-TOBACCO");
  const inRows = page.locator("tr:visible, li:visible").filter({ hasText: "প্যাকেজিং থেকে" });
  await expect(inRows).toHaveCount(1);
  await expect(inRows.first()).toContainText("E2E-BLEND");

  // The balances themselves: 90 biri out of tobacco, 90 packets into blend.
  await goto(page, "/stock");
  expect(await balanceOf(page, "E2E-TOBACCO")).toBe(tobaccoBefore - 90);
  expect(await balanceOf(page, "E2E-BLEND")).toBe(blendBefore + 90);
});
