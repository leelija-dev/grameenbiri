import { expect, test } from "@playwright/test";

import { ADMIN, IDS, VIEWER, goto, login, openAgentWeek } from "./helpers";

// Journey 9: read-only role. There is no 403 page - a missing permission
// redirects to /dashboard (src/lib/permissions.ts), so that is what we pin.
//
// NOTE: the sidebar itself is deliberately NOT asserted here. It renders as a
// disclosure tree on desktop but as a compact "More" bar on a phone, so its
// markup is viewport-specific; the redirect is the actual security property.

test("viewer can read agents but is bounced off admin pages", async ({ page }) => {
  await login(page, VIEWER.email, VIEWER.password);
  await expect(page).toHaveURL(/\/dashboard/);

  // Read pages are allowed.
  await goto(page, "/agents");
  await expect(page.getByRole("heading", { name: "এজেন্ট" })).toBeVisible();
  await goto(page, "/stock");
  // /stock redirects to the Raw Material menu (stock split 2026-12-17).
  // `exact`: the balances h2 ("Raw material balances") contains the h1's text.
  await expect(page.getByRole("heading", { name: "কাঁচা মাল", exact: true })).toBeVisible();

  // No write affordance on the week sheet (register.entry is not in the
  // viewer role): an unopened week's open button is disabled, and a DRAFT
  // week (which an admin could edit) has disabled inputs, no save button
  // and no movement form.
  await openAgentWeek(page, IDS.ag3, 0);
  await expect(page.getByRole("button", { name: "সপ্তাহ খুলুন" })).toBeDisabled();
  await openAgentWeek(page, IDS.ag2, 2);
  await expect(page.locator('input[name="net"]').first()).toBeDisabled();
  await expect(page.locator('form:has(input[name="net"]) button[type="submit"]')).toHaveCount(0);
  await expect(page.locator("#mv-kind")).toHaveCount(0);

  // Admin pages redirect instead of rendering.
  await goto(page, "/admin/users");
  await expect(page).toHaveURL(/\/dashboard/);
  await goto(page, "/admin/audit");
  await expect(page).toHaveURL(/\/dashboard/);
});

test("an admin does reach the admin section", async ({ page }) => {
  // Guard: proves the redirects above are a permission check, not a dead link.
  await login(page, ADMIN.email, ADMIN.password);
  await goto(page, "/admin/users");
  await expect(page).toHaveURL(/\/admin\/users/);
  await expect(page.locator("main h1")).toBeVisible();
  await goto(page, "/admin/audit");
  await expect(page).toHaveURL(/\/admin\/audit/);
  await expect(page.locator("main h1")).toBeVisible();
});
