import { expect, test } from "@playwright/test";

import { ADMIN, fillLogin, login } from "./helpers";

// Journey 1: login by email, by phone, and the generic failure message.

test("signs in with email and lands on the dashboard", async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("navigation").first()).toBeVisible();
  // The Agents module is a GROUP now (2026-12-21), so no top-level "এজেন্ট"
  // link exists on desktop (disclosure) or phones (behind "More") - assert a
  // flat destination instead: Payments is a tab on every viewport.
  await expect(page.getByRole("link", { name: "পেমেন্ট", exact: true })).toBeVisible();
});

test("signs in with the phone number", async ({ page }) => {
  await login(page, ADMIN.phone, ADMIN.password);
  await expect(page).toHaveURL(/\/dashboard/);
});

test("rejects unknown credentials with the generic message", async ({ page }) => {
  // A throw-away identifier: the brute-force key is per-account, so this can
  // never lock the real admin out (PLAN §6.1 allows one failure per key).
  const submit = await fillLogin(page, "e2e.nobody@grameenbiri.local", "not-the-password");
  await submit.click();
  await expect(page).toHaveURL(/error=invalid/);
  await expect(page.getByText("ইমেইল ও পাসওয়ার্ডের সংমিশ্রণ চিনা যায়নি।")).toBeVisible();
  await expect(page).not.toHaveURL(/dashboard/);
});
