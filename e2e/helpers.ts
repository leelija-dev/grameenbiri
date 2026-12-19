import { expect, type Page } from "@playwright/test";

/** Fixed credentials created by scripts/seed-e2e-fixtures.ts. */
export const ADMIN = {
  email: "e2e.admin@grameenbiri.local",
  password: "E2e#Admin2026",
  phone: "01700000001",
};
export const VIEWER = { email: "e2e.viewer@grameenbiri.local", password: "E2e#Viewer2026" };

/** Fixed row ids from scripts/seed-e2e-fixtures.ts (selectable by value). */
export const IDS = {
  wh: "e2e-wh",
  tobacco: "e2e-tobacco",
  leaf: "e2e-leaf",
  blend: "e2e-blend",
  biri: "e2e-biri",
  packet: "e2e-packet",
  packager: "e2e-pk-1",
  ag1: "e2e-ag-1",
  ag2: "e2e-ag-2",
  ag3: "e2e-ag-3",
};

/**
 * Monday of the week `offset` weeks from the current one (0 = this week,
 * 1 = next, -1 = last). Mirrors `weekBounds` in src/server/registers/formulas.ts,
 * which is UTC-only, so the value always matches the server's week cells.
 */
export function weekIso(offset = 0): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const delta = (d.getUTCDay() - 1 + 7) % 7; // weekStartDay = 1 (Monday)
  const monday = d.getTime() - delta * 86_400_000 + offset * 7 * 86_400_000;
  return new Date(monday).toISOString().slice(0, 10);
}

/**
 * Navigate inside the CURRENT default locale. `localePrefix: "as-needed"`
 * keeps the default locale BARE (/stock) and prefixes the other one
 * (/bn/stock here, because the e2e environment defaults to Bengali).
 */
export async function goto(page: Page, path: string) {
  await page.goto(path);
}

/** Fill the sign-in form and return its submit button (so a test can decide). */
export async function fillLogin(page: Page, identifier: string, password: string) {
  await page.goto("/login");
  const form = page.locator('form:has(input[name="identifier"])');
  await form.locator('input[name="identifier"]').fill(identifier);
  await form.locator('input[name="password"]').fill(password);
  return form.locator('button[type="submit"]');
}

/** Sign in and wait for the landing page. */
export async function login(page: Page, identifier: string, password: string) {
  const submit = await fillLogin(page, identifier, password);
  await submit.click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/**
 * Open `?week=` on an agent's page (the strip only honours its 8 cells, and
 * the page defaults to the current week without the param).
 */
export async function openAgentWeek(page: Page, agentId: string, offset: number) {
  const iso = weekIso(offset);
  await goto(page, `/agents/${agentId}?week=${iso}`);
  return iso;
}

/**
 * Open the selected week on the agent page - the server action lands back on
 * the sheet (with the `record_created` banner) instead of navigating.
 */
export async function openWeek(page: Page) {
  await page.getByRole("button", { name: "সপ্তাহ খুলুন" }).click();
  await expect(page.getByText("রেকর্ড তৈরি হয়েছে।")).toBeVisible();
}

/** Fill one daily row and save the sheet. */
export async function saveEntry(page: Page, dateIso: string, net: number, scrap: number) {
  await page.locator(`input[name="net"][aria-label="নিট ${dateIso}"]`).fill(String(net));
  await page.locator(`input[name="scrap"][aria-label="ছাট ${dateIso}"]`).fill(String(scrap));
  await page.locator('form:has(input[name="net"]) button[type="submit"]').click();
  await expect(page.getByText("এন্ট্রি সেভ হয়েছে।")).toBeVisible();
}

/**
 * Give material to the agent. There is no kind select any more: every entry
 * is a `given` row that posts a real `to_agent` warehouse outflow, so the
 * warehouse must actually hold the qty.
 */
export async function addMovement(page: Page, itemId: string, qty: number, whId = IDS.wh) {
  await page.locator("#mv-wh").selectOption(whId);
  await page.locator("#mv-item").selectOption(itemId);
  await page.locator("#mv-qty").fill(String(qty));
  await page.locator('form:has(#mv-qty) button[type="submit"]').click();
  await expect(page.getByText("লেনদেন যোগ হয়েছে।")).toBeVisible();
}

/**
 * Bengali-digit quantity out of a stock row ("...E2E-WH ৯,৯৪০ gram...").
 *
 * Read as a DELTA, never as an absolute: journeys before this one already
 * hand material to agents and run batches, so a fixed number would couple
 * every spec to the ones that ran before it.
 */
export async function balanceOf(page: Page, itemCode: string): Promise<number> {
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

/** Final-save through its warning dialog (irreversible). */
export async function finalSave(page: Page) {
  await page.getByRole("button", { name: "সেভ (চূড়ান্ত)" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("সেভ করার পর আর পরিবর্তন করা যাবে না");
  await dialog.getByRole("button", { name: "সেভ (চূড়ান্ত)" }).click();
  await expect(page.getByText("রেকর্ড চূড়ান্ত সেভ হয়েছে।")).toBeVisible();
}

/** Close the week through its confirmation dialog. */
export async function closeWeek(page: Page) {
  await page.getByRole("button", { name: "সপ্তাহ বন্ধ" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "সপ্তাহ বন্ধ" }).click();
  await expect(page.getByText("সপ্তাহ বন্ধ হয়েছে। ওপেনিং বহন হয়েছে।")).toBeVisible();
}

/**
 * The sheet is read-only: `DailyEntriesForm` stays mounted but every input is
 * `disabled={!canEdit}` and its save button is not rendered at all.
 */
export async function expectSheetLocked(page: Page) {
  await expect(page.locator('input[name="net"]').first()).toBeDisabled();
  await expect(page.locator('form:has(input[name="net"]) button[type="submit"]')).toHaveCount(0);
}
