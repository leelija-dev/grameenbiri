import { beforeEach, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth";
import { lastRedirect, resetActionContext } from "@test/action-context";

import { signInAction } from "./actions";

/**
 * signInAction (PLAN M1/§6.1) - the login form's only server side.
 *
 * The action reports every outcome through its redirect target, so that is
 * what gets asserted: `?error=missing` (empty form), `?error=invalid`
 * (Auth.js refused), the original deep link on success, and /dashboard for
 * anything generic. The callback sanitizer is open-redirect defence: a
 * protocol-relative, backslash- or control-character URL must NOT be
 * followed after a successful sign-in.
 *
 * signIn itself is the mocked vi.fn from vitest.setup.ts - only the HTTP
 * glue to Auth.js is faked, the routing/sanitizing logic is real.
 */

const signInMock = signIn as unknown as ReturnType<typeof vi.fn>;

function form(data: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(data)) fd.set(k, v);
  return fd;
}

/** Run the action and swallow the redirect sentinel it throws. */
async function run(data: Record<string, string>): Promise<void> {
  await signInAction(form(data)).catch(() => undefined);
}

beforeEach(() => {
  resetActionContext();
  signInMock.mockReset();
  // Default: Auth.js accepted and handed back a plain URL.
  signInMock.mockResolvedValue("/dashboard");
});

describe("input validation", () => {
  it("redirects to ?error=missing without calling Auth.js when a field is empty", async () => {
    await run({ identifier: "", password: "x" });
    expect(lastRedirect()).toBe("/login?error=missing");

    await run({ identifier: "a@b.c", password: "" });
    expect(lastRedirect()).toBe("/login?error=missing");

    expect(signInMock).not.toHaveBeenCalled();
  });

  it("trims the identifier before checking", async () => {
    await run({ identifier: "   ", password: "x" });
    expect(lastRedirect()).toBe("/login?error=missing");
    expect(signInMock).not.toHaveBeenCalled();
  });
});

describe("Auth.js outcomes", () => {
  it("redirects to ?error=invalid when Auth.js refuses the credentials", async () => {
    // next-auth returns a URL carrying the failure in the query string.
    signInMock.mockResolvedValue("/login?error=CredentialsSignin");
    await run({ identifier: "someone@example.com", password: "wrong" });

    expect(lastRedirect()).toBe("/login?error=invalid");
    expect(signInMock).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({
        identifier: "someone@example.com",
        password: "wrong",
        redirect: false,
        redirectTo: "/dashboard", // no callback -> localized dashboard
      }),
    );
  });

  it("treats an &error= failure URL as invalid too", async () => {
    signInMock.mockResolvedValue("/login?callback=%2Fstock&error=AccessDenied");
    await run({ identifier: "a", password: "b" });
    expect(lastRedirect()).toBe("/login?error=invalid");
  });

  it("redirects to ?error=invalid when Auth.js throws", async () => {
    signInMock.mockRejectedValue(new Error("network down"));
    await run({ identifier: "a", password: "b" });
    expect(lastRedirect()).toBe("/login?error=invalid");
  });

  it("redirects to ?error=invalid when Auth.js returns a non-string", async () => {
    signInMock.mockResolvedValue(undefined);
    await run({ identifier: "a", password: "b" });
    expect(lastRedirect()).toBe("/login?error=invalid");
  });
});

describe("successful sign-in destinations", () => {
  it("lands on the localized dashboard for a generic callback", async () => {
    await run({ identifier: "a", password: "b", callbackUrl: "/dashboard" });
    expect(lastRedirect()).toBe("/dashboard");
  });

  it("lands on the dashboard when no callback is given", async () => {
    await run({ identifier: "a", password: "b" });
    expect(lastRedirect()).toBe("/dashboard");
  });

  it("honours a deep link and keeps its locale prefix", async () => {
    signInMock.mockResolvedValue("/bn/stock/movements");
    await run({ identifier: "a", password: "b", callbackUrl: "/bn/stock/movements" });

    // The ORIGINAL path, not a re-localized bare one (P9 locale fix).
    expect(lastRedirect()).toBe("/bn/stock/movements");
    expect(signInMock).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/bn/stock/movements" }),
    );
  });

  it("honours an English deep link", async () => {
    await run({ identifier: "a", password: "b", callbackUrl: "/en/reports" });
    expect(lastRedirect()).toBe("/en/reports");
  });
});

describe("callback sanitizer (open-redirect defence)", () => {
  it.each([
    ["protocol-relative URL", "//evil.example"],
    ["backslash authority", "/\\evil.example"],
    ["absolute URL", "https://evil.example"],
    ["embedded control character", `/stock${String.fromCharCode(7)}`], // BEL
  ])("falls back to the dashboard for %s", async (_label, callbackUrl) => {
    await run({ identifier: "a", password: "b", callbackUrl });
    expect(lastRedirect()).toBe("/dashboard");
    // Auth.js must never be told to redirect there either.
    expect(signInMock).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({ redirectTo: "/dashboard" }),
    );
  });
});
