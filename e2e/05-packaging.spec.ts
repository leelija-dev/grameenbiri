import { expect, test, type Page } from "@playwright/test";

import { ADMIN, IDS, goto, login, saveEntry, weekIso } from "./helpers";

// Journey 7: the stock split (2026-12-17), reworked 2026-12-21.
//
//   Packaging entry  = MONEY + COUNTS + the packaged IN. The modal is gone:
//                      ONE inline form sits above the history; a counted row
//                      posts `from_packaging` straight into stock (client
//                      decision 2026-12-23 - no receipt tab), a money-only
//                      row posts nothing.
//   Agent Biri       = balance | assign | ledger  (URL-synced tabs; NO receive
//                      tab - the agent statement's daily entries post the
//                      biri_received inflows, client request 2026-12-21)
//   Packaged Product = balance | ledger  (URL-synced tabs; NO receipt tab -
//                      client request 2026-12-21: the batch-receipt form is
//                      gone, so this menu only reads what is there)
//
// The three steps are three journeys' worth of assertions in one file,
// because the pipeline only means something end to end.

/** Bengali-digit quantity out of a stock row ("...E2E-WH ৯,৯৪০ gram..."). */
async function balanceOf(page: Page, itemCode: string): Promise<number> {
  // Balances live on each menu's DEFAULT tab - read them there, never on a
  // form tab (whose tables name the same items with movement quantities).
  const row = page.locator("tr:visible, li:visible").filter({ hasText: itemCode }).first();
  const text = await row.innerText();
  const match = text.match(/([০-৯,]+)\s*gram/);
  if (!match) throw new Error(`no quantity in the ${itemCode} row: ${text}`);
  return Number(
    match[1].replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/,/g, ""),
  );
}

test("a money-only packaging entry posts no stock", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  await goto(page, "/stock/raw");
  const tobaccoBefore = await balanceOf(page, "E2E-TOBACCO");

  await goto(page, `/packaging-agents/${IDS.packager}?tab=entries`); // the register lives on the agent's statement now
  // No modal: the one entry form sits inline above the history.
  await page.locator("#pk-date").fill("2026-11-01");
  await page.locator("#pk-work").fill("500");
  await page.locator("#pk-pay").fill("200");

  // The source-biri lines are GONE: the OUT lives on an assignment now. The
  // form instead carries the brand counts and the warehouse they land in -
  // both left alone here, because a money-only row needs neither.
  await expect(page.locator('select[name="src_item_0"]')).toHaveCount(0);
  await expect(page.locator("#pk-out-wh")).toBeVisible();
  await expect(page.locator("#pk-out-wh")).toHaveValue("");

  await page.locator('form:has(#pk-date) button[type="submit"]').click();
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

test("a counted packaging entry receives the packets into stock", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // The conversion maps every brand to E2E-BLEND, so the packets this row
  // packs land on the Raw material balance - asserted there at the end.
  await goto(page, "/stock/raw");
  const blendBefore = await balanceOf(page, "E2E-BLEND");

  await goto(page, `/packaging-agents/${IDS.packager}?tab=entries`);
  await page.locator("#pk-date").fill("2026-11-02"); // no other journey uses this day
  await page.locator("#pk-bindu").fill("10");
  await page.locator("#pk-gram").fill("5");
  await page.locator("#pk-work").fill("300");
  await page.locator("#pk-pay").fill("0");
  await page.locator("#pk-out-wh").selectOption(IDS.wh);
  await page.locator('form:has(#pk-date) button[type="submit"]').click();

  await expect(page).toHaveURL(/msg=created/);

  // Below md the row renders as a card, so assert on values as text. The
  // e2e locale is Bengali, so the counts come back as Bengali digits.
  const row = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "2026-11-02" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("১৫"); // Total Pic = 10 + 5

  // ...and the stock actually moved: +15 under E2E-BLEND, one line per brand.
  await goto(page, "/stock/raw");
  expect(await balanceOf(page, "E2E-BLEND")).toBe(blendBefore + 15);
});

test("biri arrives via daily entries and is handed to a packer", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // --- 1. the agent statement's daily entries fill Agent Biri -------------
  await goto(page, "/stock/agent-biri");
  const biriBefore = await balanceOf(page, "E2E-BIRI"); // default tab = balances

  // There is no receive form any more (client request 2026-12-21): the sheet
  // is what fills this menu. AG-3's next week is written by no other journey,
  // so the entry posts a clean +90 (a re-save on an existing day would
  // delta-adjust instead).
  await goto(page, `/agents/${IDS.ag3}`);
  await saveEntry(page, weekIso(1), 90, 0);

  await goto(page, "/stock/agent-biri"); // read the balances on their tab
  expect(await balanceOf(page, "E2E-BIRI")).toBe(biriBefore + 90);

  // --- 2. ...and hand it to the packaging agent (leaves the warehouse) ----
  await goto(page, "/stock/agent-biri?tab=assign");
  await page.locator('form:has(#ab-as-qty) select[name="packagingAgentId"]').selectOption(IDS.packager);
  await page.locator('form:has(#ab-as-qty) select[name="stockItemId"]').selectOption(IDS.biri);
  await page.locator('form:has(#ab-as-qty) select[name="warehouseId"]').selectOption(IDS.wh);
  await page.locator("#ab-as-qty").fill("90");
  await page.locator('form:has(#ab-as-qty) button[type="submit"]').click();
  await expect(page.getByText("বিডি প্যাকেজিং এজেন্টকে দেওয়া হয়েছে।")).toBeVisible();
  await expect(page).toHaveURL(/tab=assign/);

  await goto(page, "/stock/agent-biri");
  expect(await balanceOf(page, "E2E-BIRI")).toBe(biriBefore);

  // The assignment is on ITS tab and OPEN, and it names the packer.
  await goto(page, "/stock/agent-biri?tab=assign");
  const assignment = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "E2E-PK-1" })
    .first();
  await expect(assignment).toBeVisible();
  await expect(assignment).toContainText("E2E-BIRI");
  await expect(assignment).toContainText("খোলা");

  // --- 3. Packaged Product: no batch-receipt form any more -----------------
  // The receipt tab was removed (client request 2026-12-21): an unknown
  // `?tab=` value renders the DEFAULT panel, and the form is simply gone.
  await goto(page, "/stock/packaged?tab=receipt");
  await expect(page.getByRole("tab", { name: "ব্যালেন্স" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#bp-qty")).toHaveCount(0);

  await goto(page, "/stock/packaged");
  const tabs = page.getByRole("tablist").getByRole("tab");
  await expect(tabs).toHaveCount(2); // balance | ledger
  await expect(page.locator("#bp-qty")).toHaveCount(0);
});
