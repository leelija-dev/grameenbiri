import { statSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { ADMIN, goto, login, weekIso } from "./helpers";

// Journey 12: agent report (client request 2026-12-17) - the new top-level
// sidebar menu: pick an agent + a date range, read their register sheets in
// the spreadsheet's layout, then download THAT filtered view as Excel/PDF.

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** "08-Dec-26" - the report's day label (src/server/reports/agent-sheets.ts). */
function dayLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${String(
    d.getUTCFullYear(),
  ).slice(2)}`;
}

test("filters an agent's sheets by date range and downloads them", async ({ page }) => {
  // Two full report generations (Excel + PDF) on a cold stack exceed the
  // global 60s; this journey sets its own budget.
  test.setTimeout(120_000);

  await login(page, ADMIN.email, ADMIN.password);

  // The new sidebar entry. On phones the nav is a tab bar + drawer whose
  // markup is viewport-specific (see 07-viewer's note), so the full sidebar
  // is only asserted where it renders.
  if (test.info().project.name === "desktop") {
    await expect(page.getByRole("link", { name: "এজেন্ট রিপোর্ট" })).toBeVisible();
  }

  await goto(page, "/agent-report");
  await expect(page.getByRole("heading", { name: "এজেন্ট রিপোর্ট" })).toBeVisible();
  // Nothing selected yet: the picker hint, no sheets.
  await expect(
    page.getByText("রেজিস্টার শিট দেখতে একজন এজেন্ট নির্বাচন করুন।"),
  ).toBeVisible();

  // AG-2's seeded week is LAST week - filter exactly onto it.
  const from = weekIso(-1);
  const to = new Date(new Date(`${from}T00:00:00Z`).getTime() + 6 * 86_400_000)
    .toISOString()
    .slice(0, 10);

  await page.locator("#ar-agent").selectOption("e2e-ag-2");
  await page.locator("#ar-from").fill(from);
  await page.locator("#ar-to").fill(to);
  await page.getByRole("button", { name: "প্রয়োগ" }).click();

  // The filter lives in the URL, so the view (and the export) is exactly this.
  await expect(page).toHaveURL(new RegExp(`agentId=e2e-ag-2`));
  await expect(page).toHaveURL(new RegExp(`from=${from}`));
  await expect(page).toHaveURL(new RegExp(`to=${to}`));

  // The sheet block: Sl. No., the seeded day row, its totals, the footer.
  await expect(page.getByText("Sl. 01")).toBeVisible();
  await expect(page.getByText(dayLabel(from), { exact: true })).toBeVisible();
  // The opening row's label cell (the block header badge also says
  // "ওপেনিং", so scope to the cell).
  await expect(page.getByRole("cell", { name: "ওপেনিং" })).toBeVisible();

  const totalRow = page.locator("tbody tr").filter({ hasText: "মোট" });
  await expect(totalRow).toHaveCount(1);
  await expect(totalRow).toContainText("১,০০০"); // net 1000, bn digits
  await expect(totalRow).toContainText("১০০"); // scrap 100

  await expect(page.getByText("ইজলা")).toBeVisible();
  // 1000 x 0.18 earned, nothing paid -> negative, so the red DUE branch.
  await expect(page.getByText("DUE:")).toBeVisible();

  // The settlement/dues visual lives on this page now (client request
  // 2026-12-19): a per-week statement block under every sheet + the history
  // at the bottom. The settle affordance flips to "already settled" once a
  // journey has settled this week, so accept either state.
  await expect(page.getByRole("heading", { name: "সাপ্তাহিক হিসাব" })).toBeVisible();
  await expect(page.locator("body")).toContainText("রেজিস্টার বাকি");
  await expect(page.locator("body")).toContainText("হপ্তা আয়");
  await expect(page.getByRole("heading", { name: "হিসাবের ইতিহাস" })).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: "হিসাব বন্ধ" })
      .or(page.getByText("ইতিমধ্যে হিসাব হয়ে গেছে।"))
      .first(),
  ).toBeVisible();

  // Instant download of the CURRENTLY visible filter (report.export, admin).
  const [xlsx] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "এক্সেল" }).click(),
  ]);
  expect(xlsx.suggestedFilename()).toMatch(/^agent_sheets-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsxPath = await xlsx.path();
  expect(xlsxPath).not.toBeNull();
  expect(statSync(xlsxPath!).size).toBeGreaterThan(1_000);

  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "পিডিএফ" }).click(),
  ]);
  expect(pdf.suggestedFilename()).toMatch(/^agent_sheets-\d{4}-\d{2}-\d{2}\.pdf$/);
  const pdfPath = await pdf.path();
  expect(pdfPath).not.toBeNull();
  expect(statSync(pdfPath!).size).toBeGreaterThan(1_000);
});
