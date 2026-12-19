import { expect, test, type Page } from "@playwright/test";

import { ADMIN, IDS, balanceOf, goto, login, weekIso } from "./helpers";

// Journey 6: give material -> settlement -> DUE, then daily entries -> biri
// stock. (The dispatch/return flow is gone: giving material now posts the
// warehouse outflow itself, and the sheet posts the biri it produces.)

/** Open this week's sheet if nobody has opened it yet. */
async function ensureWeekOpen(page: Page) {
  const open = page.getByRole("button", { name: "সপ্তাহ খুলুন" });
  if (await open.isVisible().catch(() => false)) {
    await open.click();
    await expect(page.getByText("রেকর্ড তৈরি হয়েছে।")).toBeVisible();
  }
}

test("give material to an agent, then settle the closed week", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // --- agents list --------------------------------------------------------
  await goto(page, "/agents");
  await expect(page.locator("body")).toContainText("E2E-AG-1");
  await expect(page.locator("body")).toContainText("E2E-AG-2");
  await expect(page.locator("body")).toContainText("E2E-AG-3");
  // The list is a "who needs work" board: address + this week at a glance.
  await expect(page.locator("body")).toContainText("হাট রোড, বাড়ি ১২");
  // Bengali digits throughout: "১/৭ দিন", never a Latin "7".
  await expect(page.locator("body")).toContainText("/৭");

  // --- statement for the seeded (closed) week ----------------------------
  // Writes land back WITHOUT ?week=, which would re-select the agent's
  // newest (still open) week and hide the statement, so re-enter the week
  // after every write.
  const statement = `/agents/${IDS.ag2}?week=${weekIso(-1)}`;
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
  // The closed statement week has no form; open the CURRENT week instead.
  await goto(page, `/agents/${IDS.ag2}?week=${weekIso(0)}`);
  await ensureWeekOpen(page);

  // Read the balance first: earlier journeys already handed material out,
  // so only the delta proves THIS dispatch moved the warehouse.
  await goto(page, "/stock/raw");
  const tobaccoBefore = await balanceOf(page, "E2E-TOBACCO");

  await goto(page, `/agents/${IDS.ag2}?week=${weekIso(0)}`);
  await page.locator("#mv-wh").selectOption(IDS.wh);
  await page.locator("#mv-item").selectOption(IDS.tobacco);
  await page.locator("#mv-qty").fill("500");
  await page.locator('form:has(#mv-qty) button[type="submit"]').click();
  await expect(page.getByText("লেনদেন যোগ হয়েছে।")).toBeVisible();

  // The sheet row and the warehouse balance both moved.
  await goto(page, "/stock/raw");
  expect(await balanceOf(page, "E2E-TOBACCO")).toBe(tobaccoBefore - 500);

  // --- settle the week (irreversible snapshot) ---------------------------
  await goto(page, statement);
  await expect(page.locator("body")).toContainText("রেজিস্টার বাকি");
  expect(await readDue()).toBe(dueBefore);

  await page.getByRole("button", { name: "হিসাব বন্ধ" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("অপরিবর্তনীয় হিসাব স্ন্যাপশট");
  await dialog.getByRole("button", { name: "হিসাব বন্ধ" }).click();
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

  // A fresh draft week for AG-1: net 1000 + scrap 100 of biri must land in
  // warehouse stock as two separately tagged rows, ready for packaging.
  const iso = weekIso(1);
  await goto(page, `/agents/${IDS.ag1}?week=${iso}`);
  await ensureWeekOpen(page);

  await goto(page, "/stock/agent-biri");
  const biriBefore = await balanceOf(page, "E2E-BIRI");

  await goto(page, `/agents/${IDS.ag1}?week=${iso}`);
  await page.locator(`input[name="net"][aria-label="নিট ${iso}"]`).fill("1000");
  await page.locator(`input[name="scrap"][aria-label="ছাট ${iso}"]`).fill("100");
  await page.locator('form:has(input[name="net"]) button[type="submit"]').click();
  await expect(page.getByText("এন্ট্রি সেভ হয়েছে।")).toBeVisible();

  // Stock -> Agent biri shows the finished biri that just came in.
  await goto(page, "/stock/agent-biri");
  expect(await balanceOf(page, "E2E-BIRI")).toBe(biriBefore + 1100);
});
