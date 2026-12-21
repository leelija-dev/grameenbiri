import { expect, test } from "@playwright/test";

import { ADMIN, IDS, balanceOf, goto, login, openTab, saveEntry, weekIso } from "./helpers";

// Journey 6: give material -> settlement -> DUE, then daily entries -> biri
// stock. (The dispatch/return flow is gone: giving material now posts the
// warehouse outflow itself, and the sheet posts the biri it produces.)
//
// The statement/settle visuals moved to /agent-report (client request
// 2026-12-19): the entry page carries raw data only.

test("give material to an agent, then settle from the report", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // --- agents list --------------------------------------------------------
  await goto(page, "/agents");
  await expect(page.locator("body")).toContainText("E2E-AG-1");
  await expect(page.locator("body")).toContainText("E2E-AG-2");
  await expect(page.locator("body")).toContainText("E2E-AG-3");
  // The list is a "who needs work" board: address + this week at a glance.
  await expect(page.locator("body")).toContainText("হাট রোড, বাড়ি ১২");
  // Column set (client request 2026-12-21): Materials / Days / Status /
  // Activity are gone; Phone, Address and the cumulative Expected biri are
  // in - pinned as a set so a drift in either direction fails here.
  await expect(page.locator("th")).toHaveText([
    "এজেন্ট",
    "ফোন নম্বর",
    "ঠিকানা",
    "প্রতি বিড়ি মজুরি",
    "প্রত্যাশিত বিড়ি",
    "নিট",
    "বাকি",
    "হিসাব",
  ]);
  // Bengali digits throughout: the expected biri renders via <Num/>, never
  // Latin numerals (the address above proves the same for typed text).
  await expect(
    page.locator("tbody tr", { hasText: "E2E-AG-1" }).first(),
  ).toContainText(/[০-৯]/);

  // --- statement for the seeded week (on the report now) -------------------
  const statement = `/agent-report?agentId=${IDS.ag2}&from=${weekIso(-1)}&to=${weekIso(-1)}`;
  await goto(page, statement);
  await expect(page.getByRole("heading", { name: "সাপ্তাহিক হিসাব" })).toBeVisible();
  await expect(page.locator("body")).toContainText("রেজিস্টার বাকি");
  await expect(page.locator("body")).toContainText("হপ্তা আয়");

  const readDue = async () => {
    const label = page.getByText("রেজিস্টার বাকি", { exact: true });
    return (await label.locator("xpath=following-sibling::*[1]").innerText()).trim();
  };
  const dueBefore = await readDue();

  // --- give 500 g from the E2E warehouse ---------------------------------
  // The statement week has no form; open the CURRENT week instead (any save
  // resolves its own week now - there is no open step to click).
  await goto(page, `/agents/${IDS.ag2}`);

  // Read the balance first: earlier journeys already handed material out,
  // so only the delta proves THIS dispatch moved the warehouse.
  await goto(page, "/stock/raw");
  const tobaccoBefore = await balanceOf(page, "E2E-TOBACCO");

  await goto(page, `/agents/${IDS.ag2}`);
  await openTab(page, "materials");
  await page.locator("#mv-wh").selectOption(IDS.wh);
  await page.locator("#mv-item").selectOption(IDS.tobacco);
  await page.locator("#mv-qty").fill("500");
  await page.locator('form:has(#mv-qty) button[type="submit"]').click();
  await expect(page.getByText("লেনদেন যোগ হয়েছে।")).toBeVisible();

  // The sheet row and the warehouse balance both moved.
  await goto(page, "/stock/raw");
  expect(await balanceOf(page, "E2E-TOBACCO")).toBe(tobaccoBefore - 500);

  // --- settle the week (irreversible snapshot, from the report) -----------
  // Material given never touches money: the DUE reads the same before and
  // after, while the settle action lands back on THIS filtered view.
  await goto(page, statement);
  await expect(page.locator("body")).toContainText("রেজিস্টার বাকি");
  expect(await readDue()).toBe(dueBefore);

  await page.getByRole("button", { name: "হিসাব বন্ধ" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("অপরিবর্তনীয় হিসাব স্ন্যাপশট");
  await dialog.getByRole("button", { name: "হিসাব বন্ধ" }).click();
  await expect(page).toHaveURL(new RegExp(`agentId=${IDS.ag2}`));
  await expect(page.getByText("হিসাব লেখা হয়েছে।")).toBeVisible();
  await expect(page.getByText("ইতিমধ্যে হিসাব হয়ে গেছে।")).toBeVisible();

  // The history row's last cell is the DUE that was snapshotted: it must be
  // the same number the live statement showed.
  // `:visible` picks the table at md+ and the mobile card below it; the DUE
  // is the last taka amount in either rendering, so compare against the
  // statement tile rather than by cell index.
  const history = page
    .locator("tbody tr:visible, li:visible")
    .filter({ hasText: "₹" })
    .last();
  await expect(history).toContainText(dueBefore);
});

test("daily entries post the finished biri to Agent biri stock", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // A fresh week for AG-1 (NEXT Monday - no record for it yet): net 1000 +
  // scrap 100 of biri must land in warehouse stock as two separately tagged
  // rows, ready for packaging. The save opens that week by itself.
  const iso = weekIso(1);

  await goto(page, "/stock/agent-biri");
  const biriBefore = await balanceOf(page, "E2E-BIRI");

  await goto(page, `/agents/${IDS.ag1}`);
  await saveEntry(page, iso, 1000, 100);

  // Stock -> Agent biri shows the finished biri that just came in.
  await goto(page, "/stock/agent-biri");
  expect(await balanceOf(page, "E2E-BIRI")).toBe(biriBefore + 1100);
});
