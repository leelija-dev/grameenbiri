import { expect, test } from "@playwright/test";

import { ADMIN, VIEWER, goto, login } from "./helpers";

// Journey 9: read-only role. There is no 403 page - a missing permission
// redirects to /dashboard (src/lib/permissions.ts), so that is what we pin.
//
// NOTE: the sidebar itself is deliberately NOT asserted here. It renders as a
// disclosure tree on desktop but as a compact "More" bar on a phone, so its
// markup is viewport-specific; the redirect is the actual security property.

test("viewer can read registers but is bounced off admin pages", async ({ page }) => {
  await login(page, VIEWER.email, VIEWER.password);
  await expect(page).toHaveURL(/\/dashboard/);

  // Read pages are allowed.
  await goto(page, "/registers");
  await expect(page.getByRole("heading", { name: "রেজিস্টার" })).toBeVisible();
  await goto(page, "/stock");
  await expect(page.getByRole("heading", { name: "স্টক" })).toBeVisible();

  // No write affordance on a book (register.entry is not in the viewer role).
  await goto(page, "/registers/e2e-book");
  await expect(page.locator('form:has(select[name="agentId"])')).toHaveCount(0);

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
