import { expect, test } from "@playwright/test";

import { ADMIN, IDS, balanceOf, goto, login, openTab, saveEntry, weekIso } from "./helpers";

// Journey 6: give material -> warehouse outflow, then daily entries -> biri
// stock. (The dispatch/return flow is gone: giving material now posts the
// warehouse outflow itself, and the sheet posts the biri it produces. The
// settlement visuals went away entirely on 2026-12-21.)

test("give material to an agent", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // --- agents list --------------------------------------------------------
  await goto(page, "/agents");
  await expect(page.locator("body")).toContainText("E2E-AG-1");
  await expect(page.locator("body")).toContainText("E2E-AG-2");
  await expect(page.locator("body")).toContainText("E2E-AG-3");
  // The list is a "who needs work" board: address + this week at a glance.
  await expect(page.locator("body")).toContainText("হাট রোড, বাড়ি ১২");
  // Column set (client request 2026-12-21): Materials / Days / Status /
  // Activity are gone; Phone, Address and the cumulative Expected finished
  // product are in - pinned as a set so a drift in either direction fails here.
  await expect(page.locator("th")).toHaveText([
    "এজেন্ট",
    "ফোন নম্বর",
    "ঠিকানা",
    "প্রতি বিড়ি মজুরি",
    "প্রত্যাশিত প্রস্তুত পণ্য",
    "নিট",
    "বাকি",
    "হিসাব",
  ]);
  // Bengali digits throughout: the expected finished product renders via
  // <Num/>, never Latin numerals (the address above proves the same for
  // typed text).
  await expect(
    page.locator("tbody tr", { hasText: "E2E-AG-1" }).first(),
  ).toContainText(/[০-৯]/);

  // --- give 500 g from the E2E warehouse ---------------------------------
  // The report week has no form; open the CURRENT week instead (any save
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
