import { expect, test } from "@playwright/test";

import { ADMIN, IDS, goto, login, weekIso } from "./helpers";

// Journey 6: dispatch -> return -> settlement -> DUE.

test("dispatch, record a return, then settle the closed week", async ({ page }) => {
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
  // The dispatch/return actions redirect back WITHOUT ?week=, which would
  // re-select the agent's newest (still open) week and hide the statement,
  // so re-enter the week after every write.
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

  // --- dispatch 500 g from the E2E warehouse -----------------------------
  await page.locator("#dp-wh").selectOption(IDS.wh);
  await page.locator("#dp-item").selectOption(IDS.tobacco);
  await page.locator("#dp-qty").fill("500");
  await page.locator('form:has(#dp-qty) button[type="submit"]').click();
  await expect(page.getByText("লেনদেন লেখা হয়েছে।")).toBeVisible();
  await expect(page.locator("body")).toContainText(/০\s*\/\s*৫০০/);

  // --- return 200 g ------------------------------------------------------
  await page.locator('input[id^="rt-"]').first().fill("200");
  await page.getByRole("button", { name: "ফেরত লিখুন" }).first().click();
  await expect(page.getByText("উপাদানের ফেরত লেখা হয়েছে।")).toBeVisible();
  await expect(page.locator("body")).toContainText(/২০০\s*\/\s*৫০০/);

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
