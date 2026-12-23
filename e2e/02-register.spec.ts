import { expect, test } from "@playwright/test";

import {
  ADMIN,
  IDS,
  addMovement,
  addPayment,
  goto,
  login,
  openAgentWeek,
  openTab,
  saveEntry,
  weekIso,
} from "./helpers";

// Journeys 2 + 3: entry across the three tabs (client request 2026-12-19 -
// the agent page is RAW DATA ENTRY: Daily entries / Raw material given /
// Payments), and the week-2 carry-forward, which is now a REPORT visual
// because the entry page shows no derived numbers at all.

test("entry across three tabs, always editable, visuals on the report", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  const iso = await openAgentWeek(page, IDS.ag1, 0);

  // No open-week step any more: the single-day form is on the page from the
  // start, and the date it posts decides which week record gets used.
  await expect(page.locator("#de-date")).toBeVisible();

  // LIVE "Expected finished product" beside Net: typing net must move the
  // figure by the amount typed, and clearing it must land back on exactly
  // the baseline (no arithmetic here - unit tests own the formula; this
  // pins that the readout reacts at all). Scrap moves it too (1:1, since
  // scrap counts as received even though it pays 0).
  const expected = page.locator("#de-expected");
  const baseline = await expected.innerText();
  await page.locator("#de-net").fill("100");
  await expect(expected).not.toHaveText(baseline);
  await page.locator("#de-net").fill("");
  await expect(expected).toHaveText(baseline);
  await page.locator("#de-scrap").fill("100");
  await expect(expected).not.toHaveText(baseline);
  await page.locator("#de-scrap").fill("");
  await expect(expected).toHaveText(baseline);

  // Three tabs, straight from the URL - each entry type has its own panel.
  await expect(page.getByRole("tab", { name: "দৈনিক এন্ট্রি" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "দেওয়া কাঁচা মাল" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "পেমেন্ট" })).toBeVisible();

  await saveEntry(page, iso, 1000, 100); // entries tab (the default)
  await addMovement(page, IDS.tobacco, 2000); // opens the Materials tab
  await addPayment(page, 500, iso); // opens the Payments tab

  // The tab survives a refresh (it lives in the URL, not client state).
  await expect(page).toHaveURL(/tab=payments/);
  await page.reload();
  await expect(page.locator("#pay-amount")).toBeVisible();

  // Weeks never freeze: back on the entries tab everything is still editable.
  await openTab(page, "entries");
  await expect(page.locator("#de-net")).toBeEnabled();
  await expect(
    page.locator('form:has(input[name="net"]) button[type="submit"]'),
  ).toBeVisible();

  // ...and the day just saved sits in the history list below, on its sheet.
  // `:visible` picks the table at md+ and the mobile card below it.
  const saved = page.locator("tbody tr:visible, li:visible").filter({ hasText: iso });
  await expect(saved).toBeVisible();
  await expect(saved).toContainText("Sl. ");

  // The visuals moved to the report: খরচ = (1000+100) × 0.44 = 484,
  // জের = 2000 − 484 = 1516, হপ্তা = 1000 × 0.21 = 210.
  await page.getByRole("link", { name: "রিপোর্ট দেখুন" }).click();
  await expect(page).toHaveURL(/agent-report\?agentId=/);
  await expect(page.locator("body")).toContainText("৪৮৪");
  await expect(page.locator("body")).toContainText("১,৫১৬");
  await expect(page.locator("body")).toContainText("২১০");
});

test("the next week's opening carries last week's জের live (no close)", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  const iso = await openAgentWeek(page, IDS.ag2, 0);

  // AG-2's seeded record lives in LAST week: given 2000 g, (1000+100) × 0.44
  // = 484 খরচ -> জের 1516. Opening THIS week must inherit it live - nothing
  // was ever closed.
  // Any save opens the week now: drop a token payment on THIS week's date so
  // the report has a second block to carry last week's balance into.
  await addPayment(page, 1, iso);

  // The carry is a report visual now: read both weeks in one range.
  const from = weekIso(-1);
  const to = weekIso(0);
  await goto(page, `/agent-report?agentId=${IDS.ag2}&from=${from}&to=${to}`);

  // Last week's footer জের (১,৫১৬) and this week's opening = the same number.
  await expect(page.locator("body")).toContainText("১,৫১৬");
  // The second block is badge-marked as carried; the first is the first week.
  await expect(page.getByText("আগের সপ্তাহ থেকে বহন")).toBeVisible();
  // The sheet's material column is named after the item (the settlement
  // estimate, which used to spell out the item CODE, is gone).
  await expect(page.locator("body")).toContainText("তামাক");
});

test("a saved day edits from its history row and survives a date filter", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  const iso = await openAgentWeek(page, IDS.ag1, 0);

  await saveEntry(page, iso, 1000, 100);

  // Edit: the history row's link prefills the top form with that day, which
  // the test recognises by its prefilled net. (`:visible` picks the table at
  // md+ and the mobile card below it.)
  const row = page.locator("tbody tr:visible, li:visible").filter({ hasText: iso });
  await row.getByRole("link", { name: "সম্পাদনা" }).click();
  await expect(page.locator("#de-net")).toHaveValue("1000");
  await page.locator("#de-net").fill("1500");
  await page.locator('form:has(input[name="net"]) button[type="submit"]').click();
  await expect(page.getByText("এন্ট্রি সেভ হয়েছে।")).toBeVisible();

  const edited = page.locator("tbody tr:visible, li:visible").filter({ hasText: iso });
  await expect(edited).toContainText("১,৫০০"); // net 1500, bn digits
  await expect(edited).toContainText("Sl. ");

  // Filter: a range with no data hides the day; Clear brings it back.
  await page.locator("#hf-from").fill(weekIso(-2));
  await page.locator("#hf-to").fill(weekIso(-1));
  await page.getByRole("button", { name: "প্রয়োগ" }).click();
  await expect(
    page.locator("tbody tr:visible, li:visible").filter({ hasText: iso }),
  ).toHaveCount(0);

  await page.locator('form[method="get"]').getByRole("link", { name: "মুছুন" }).click();
  await expect(
    page.locator("tbody tr:visible, li:visible").filter({ hasText: iso }),
  ).toHaveCount(1);
});
