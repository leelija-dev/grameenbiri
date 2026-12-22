import { expect, test } from "@playwright/test";

import { ADMIN, IDS, goto, login } from "./helpers";

// Journey: the menus reworked 2026-12-21, register moved 2026-12-22.
//
//   Stock → Agent Biri     - three URL-synced tabs (balance | assign |
//                            ledger), each an action form above its
//                            own filtered, paginated history. No receive
//                            tab: daily entries post the inflows.
//   Stock → Packaged       - two URL-synced tabs (balance | ledger); the
//                            batch-receipt tab is gone (2026-12-21).
//   Packaging agents       - a child of the "Agents" group (Product agents |
//                            Packaging agents): the list + workload +
//                            dialogs + search, a row button opening that
//                            agent's statement at /packaging-agents/[id] -
//                            whose tabs are the assignments and that
//                            agent's own "Daily entries" register (moved
//                            here from the landing page 2026-12-22; the
//                            old Receipts tab is gone).
//
// The server renders exactly one panel per URL and the tab bar is plain
// links, so every tab is shareable and back/forward-safe.

test("agent-biri and packaged split into URL-synced tabs", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // --- Agent Biri: balance is the default, forms live on their own tabs ---
  await goto(page, "/stock/agent-biri");
  await expect(page.getByRole("tab", { name: "ব্যালেন্স" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // The balances card renders - and NO form.
  await expect(page.locator("#ab-as-qty")).toHaveCount(0);

  await page.getByRole("tab", { name: "অর্পণ" }).click();
  await expect(page).toHaveURL(/tab=assign/);
  await expect(page.locator("#ab-as-qty")).toBeVisible();
  // ...with its own filter bar and history pager.
  await expect(page.locator("#fb-fagent")).toBeVisible();

  await page.getByRole("tab", { name: "খতিয়ান" }).click();
  await expect(page).toHaveURL(/tab=ledger/);
  await expect(page.locator("#fb-fkind")).toBeVisible();

  // Real links: the browser's back button walks the tab history.
  await page.goBack();
  await expect(page).toHaveURL(/tab=assign/);

  // --- Packaged Product: balance | ledger, and NO receipt tab ------------
  await goto(page, "/stock/packaged");
  await expect(page.getByRole("tab", { name: "ব্যালেন্স" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // The batch-receipt form is gone: no #bp-qty anywhere, only two tabs.
  await expect(page.locator("#bp-qty")).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(2);
  // An unknown `?tab=` value renders the DEFAULT panel (Balance) - the old
  // receipt URL keeps working instead of 404ing, with no form anywhere.
  await goto(page, "/stock/packaged?tab=receipt");
  await expect(page.getByRole("tab", { name: "ব্যালেন্স" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#bp-qty")).toHaveCount(0);

  await page.getByRole("tab", { name: "খতিয়ান" }).click();
  await expect(page).toHaveURL(/tab=ledger/);
  await expect(page.locator("#fb-fitem")).toBeVisible();
});

test("packaging agents are managed under the Agents group", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);

  // The new sidebar entry opens the management page (the seed's packer).
  // On phones the nav is a drawer (see 07-viewer's note), so the entry point
  // is only asserted where the sidebar renders. Packaging agents is a CHILD
  // of the "Agents" group since 2026-12-21, and that group is collapsed on
  // /dashboard - open the disclosure first, then follow the child link.
  if (test.info().project.name === "desktop") {
    await page.getByRole("button", { name: "এজেন্ট", exact: true }).click();
    await page.getByRole("link", { name: "প্যাকেজিং এজেন্ট", exact: true }).click();
    await expect(page).toHaveURL(/packaging-agents/);
  } else {
    await goto(page, "/packaging-agents");
  }
  await expect(page.getByRole("heading", { name: "প্যাকেজিং এজেন্ট", exact: true })).toBeVisible();
  // `:visible` picks the table at md+ and the mobile card below it.
  const rows = page.locator("tbody tr:visible, li:visible");
  await expect(rows.filter({ hasText: "E2E-PK-1" })).toBeVisible();

  // Create through the header dialog. There is no code field: the server
  // mints the next free PA-### (client request 2026-12-22), so the row is
  // tracked by name until the edit dialog reveals its code.
  await page.getByRole("button", { name: "নতুন প্যাকেজিং এজেন্ট" }).first().click();
  const create = page.getByRole("dialog");
  await create.locator("#pa-name").fill("E2E New Packer");
  await create.getByRole("button", { name: "তৈরি করুন" }).click();
  await expect(page.getByText("প্যাকেজিং এজেন্ট সেভ হয়েছে।")).toBeVisible();
  await expect(rows.filter({ hasText: "E2E New Packer" })).toBeVisible();

  // Edit it through the row's dialog: the generated code is the locked handle.
  await rows.filter({ hasText: "E2E New Packer" }).getByRole("button", { name: "সংশোধন" }).click();
  const edit = page.getByRole("dialog");
  const newCode = await edit.locator("#pa-code").inputValue();
  expect(newCode).toMatch(/^PA-\d{3,}$/);
  await edit.locator("#pa-name").fill("E2E Packer Renamed");
  await edit.getByRole("button", { name: "সংশোধন" }).click();
  await expect(page.getByText("প্যাকেজিং এজেন্ট আপডেট হয়েছে।")).toBeVisible();
  await expect(rows.filter({ hasText: "E2E Packer Renamed" })).toBeVisible();

  // Deactivate, then read the inactive badge off the row.
  await rows
    .filter({ hasText: newCode })
    .getByRole("button", { name: "নিষ্ক্রিয় করুন" })
    .click();
  await expect(page.getByText("প্যাকেজিং এজেন্ট নিষ্ক্রিয় হয়েছে।")).toBeVisible();
  await expect(
    rows.filter({ hasText: newCode }).getByText("নিষ্ক্রিয়", { exact: true }),
  ).toBeVisible();

  // Search narrows the list (URL-synced, so it survives a refresh) ...
  await page.locator("#fb-q").fill(newCode);
  await page.getByRole("button", { name: "প্রয়োগ" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${newCode}`));
  await expect(rows).toHaveCount(1);

  // ...and Clear drops back to the whole list.
  await page.getByRole("link", { name: "মুছুন" }).click();
  await expect(page).not.toHaveURL(/q=/);
  await expect(rows.filter({ hasText: "E2E-PK-1" })).toBeVisible();

  // --- a row opens that agent's statement (the /agents → /agents/[id] shape)
  await rows
    .filter({ hasText: "E2E-PK-1" })
    .getByRole("link", { name: "হিসাব" })
    .click();
  await expect(page).toHaveURL(/\/packaging-agents\/[A-Za-z0-9]+/);
  await expect(
    page.getByRole("heading", { name: "E2E-PK-1", exact: false }),
  ).toBeVisible();
  // Its default tab is the assignment list, with the workload on top.
  await expect(page.getByRole("tab", { name: "অর্পণ" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#fb-fstatus")).toBeVisible();

  // The register is a TAB of the AGENT'S STATEMENT now (agent-wise,
  // 2026-12-22, in place of the Receipts tab) - /packaging is gone as a
  // destination and the sidebar carries a single packaging entry (nested
  // under the Agents group).
  await goto(page, `/packaging-agents/${IDS.packager}?tab=entries`);
  await expect(page.getByRole("tab", { name: "দৈনিক এন্ট্রি" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#pk-date")).toBeVisible();
  // Exactly two tabs: assignments + entries (Receipts is gone).
  await expect(page.getByRole("tablist").getByRole("tab")).toHaveCount(2);

  await goto(page, "/packaging");
  // The old register URL has no global target anymore: it lands on the list.
  await expect(page).toHaveURL(/packaging-agents$/);
  await expect(page).not.toHaveURL(/tab=/);
});
