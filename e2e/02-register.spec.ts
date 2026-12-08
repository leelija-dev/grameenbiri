import { expect, test } from "@playwright/test";

import {
  ADMIN,
  IDS,
  addMovement,
  closeWeek,
  createRecord,
  expectSheetLocked,
  finalSave,
  login,
  openBookWeek,
  saveEntry,
} from "./helpers";

// Journeys 2 + 3 + 4: register entry -> final save -> read-only, first-week
// manual opening + week lock, and the week-2 carry-forward.

test("entry -> final save -> read-only", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  const iso = await openBookWeek(page, 0);

  await expect(page.getByText("এই সপ্তাহে এখনো কোনো রেকর্ড নেই।")).toBeVisible();

  // First record of the week: the server action lands on the sheet.
  await createRecord(page, IDS.ag1);

  // First-ever record for this agent -> manual opening.
  await expect(page.getByText("ম্যানুয়াল ওপেনিং (প্রথম সপ্তাহ)")).toBeVisible();
  await expect(page.getByText("খসড়া", { exact: true }).first()).toBeVisible();

  await saveEntry(page, iso, 1000, 100);
  await addMovement(page, "opening", IDS.tobacco, 2000);

  // Footer math (the client's spreadsheet): খরচ = (1000+100) × 0.44 = 484
  // জের = 2000 − 484 = 1516 ; হপ্তা = 1000 × 0.21 = 210
  await expect(page.locator("body")).toContainText("৪৮৪");
  await expect(page.locator("body")).toContainText("১,৫১৬");
  await expect(page.locator("body")).toContainText("২১০");

  await finalSave(page);

  // Read-only: canEdit = !isFinal && open, so the sheet locks (the movement
  // form is unmounted, the daily inputs go disabled and lose their save).
  await expect(page.getByText("চূড়ান্ত", { exact: true }).first()).toBeVisible();
  await expectSheetLocked(page);
  await expect(page.locator("#mv-kind")).toHaveCount(0);

  // Back on the book page: Sl. No. is sequential per book, per week.
  await openBookWeek(page, 0);
  await expect(page.locator(`a[href*="week=${iso}"]`)).toContainText("Sl. 01");
});

test("first-week manual opening, final save and week lock", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  const iso = await openBookWeek(page, 1);

  await createRecord(page, IDS.ag3);
  await expect(page.getByText("ম্যানুয়াল ওপেনিং (প্রথম সপ্তাহ)")).toBeVisible();

  await saveEntry(page, iso, 500, 0);
  await addMovement(page, "opening", IDS.tobacco, 1500);
  await finalSave(page);
  await closeWeek(page);

  // Closed: the sheet is locked and the movement form is gone.
  await expect(page.getByText("বন্ধ", { exact: true }).first()).toBeVisible();
  await expect(page.locator("#mv-kind")).toHaveCount(0);
  await expectSheetLocked(page);
});

test("week-2 carries last week's জের forward as the opening", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await openBookWeek(page, 2);

  // AG-2's seeded record lives in LAST week: opening 2000 g, (1000+100) × 0.44
  // = 484 খরচ -> জের 1516. Creating this week's record materialises it.
  await createRecord(page, IDS.ag2);
  await expect(page.getByText("আগের সপ্তাহ থেকে বহন")).toBeVisible();
  await expect(page.getByText("ওপেনিং", { exact: true }).first()).toBeVisible();
  await expect(page.locator("body")).toContainText("E2E-TOBACCO");
  await expect(page.locator("body")).toContainText("১,৫১৬");
});
