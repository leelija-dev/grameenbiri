/**
 * Shared state for SERVER ACTION tests.
 *
 * Actions are `"use server"` modules that call `auth()`, `redirect()` and
 * `getLocale()` - all of which need either a browser session, the Next.js
 * request context, or middleware. `vitest.setup.ts` mocks those three modules
 * and reads this file, so an action test can:
 *
 *   - run the REAL permission check and the REAL database write
 *   - assert on where the action tried to redirect (actions signal success
 *     and failure purely through redirect targets)
 *   - switch the acting user, or log them out entirely, per test
 *
 * The database underneath is never mocked: `pnpm test:service` points
 * DATABASE_URL at grameenbiri_service_test.
 */

export type TestSession = {
  user: { id: string; name?: string; sessionId?: string };
} | null;

/** Default: the fixture user, which seedFixtures() gives the admin role. */
export const actionContext: { session: TestSession } = {
  session: { user: { id: "svc-user-1", name: "Service Fixture" } },
};

/** Every `redirect()` the actions under test called, in order. */
export const redirects: string[] = [];

/**
 * Cookie names the actions under test DELETED. `next/headers` is mocked in
 * vitest.setup.ts (there is no request scope in a bare test process), and the
 * mock records the writes here so an action can be asserted on them.
 */
export const deletedCookies: string[] = [];

export function resetActionContext(): void {
  actionContext.session = { user: { id: "svc-user-1", name: "Service Fixture" } };
  redirects.length = 0;
  deletedCookies.length = 0;
}

/** Run a test as a different user, or as nobody (null = signed out). */
export function actAs(userId: string | null): void {
  actionContext.session = userId ? { user: { id: userId } } : null;
}

/** The last redirect target, or undefined if the action never redirected. */
export function lastRedirect(): string | undefined {
  return redirects[redirects.length - 1];
}

/** Build the FormData an action expects from plain field values. */
export function form(data: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(data)) fd.set(key, value);
  return fd;
}
