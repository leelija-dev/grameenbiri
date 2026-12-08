import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

/**
 * Server-action test harness (see test/action-context.ts).
 *
 * Actions are `"use server"` functions whose entire contract is: check a
 * session, check a permission, write to the database, then `redirect()`.
 * These three mocks remove only the parts that need a running Next.js server;
 * the permission check and the database write are the REAL ones.
 *
 * They live in the setup file so every *.service.test.ts gets them without
 * repeating 20 lines of vi.mock boilerplate per file.
 */

// A real session object, switchable per test via actAs(). signIn/signOut/
// handlers are exported because some modules import them alongside auth.
// signIn is a vi.fn so the login action tests can vary what Auth.js "returns"
// (a URL, an error URL, a throw) without re-mocking the module.
// src/lib/auth.service.test.ts calls vi.unmock() to opt OUT of this - it
// tests the real credential verifier, not the HTTP glue.
vi.mock("@/lib/auth", async () => {
  const { actionContext } = await import("@test/action-context");
  return {
    auth: async () => actionContext.session,
    signIn: vi.fn(async () => null),
    signOut: vi.fn(async () => undefined),
    handlers: {},
  };
});

// Next's real redirect() throws an INTERNAL_REDIRECT sentinel that only the
// framework can interpret. Capturing the target and throwing keeps the control
// flow identical (redirect ends the action) while making the destination
// assertable - which is how actions report success and failure.
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  const { redirects } = await import("@test/action-context");
  return {
    ...actual,
    redirect: (href: string) => {
      redirects.push(href);
      throw new Error(`REDIRECT:${href}`);
    },
  };
});

// getLocale()/getTranslations() read middleware-set request state that does
// not exist in a bare test process. Tests run in bn - the client's default.
vi.mock("next-intl/server", () => ({
  getLocale: async () => "bn",
  getTranslations: async () => (key: string) => key,
  getMessages: async () => ({}),
  setRequestLocale: () => undefined,
}));
