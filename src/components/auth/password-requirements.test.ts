import { describe, expect, it } from "vitest";

import { checkPasswordRules, isPasswordAcceptable } from "./password-requirements";

function metIds(password: string): string[] {
  return checkPasswordRules(password)
    .filter((rule) => rule.met)
    .map((rule) => rule.id);
}

describe("checkPasswordRules", () => {
  it("marks every rule unmet for an empty password", () => {
    expect(metIds("")).toEqual([]);
  });

  it("accepts a strong password", () => {
    expect(isPasswordAcceptable("Str0ng!Pass")).toBe(true);
  });

  it("rejects short passwords", () => {
    expect(metIds("Ab!1")).not.toContain("min");
  });

  it("rejects passwords without a digit", () => {
    expect(metIds("!!!!secret")).not.toContain("number");
  });

  it("rejects passwords without a special character", () => {
    expect(metIds("Password123")).not.toContain("special");
  });

  it("rejects well-known passwords even when they look complex", () => {
    expect(metIds("P@ssw0rd")).not.toContain("common");
    expect(isPasswordAcceptable("P@ssw0rd")).toBe(false);
  });

  it("is case-insensitive on the common-password deny-list", () => {
    expect(metIds("PASSWORD123")).not.toContain("common");
  });
});
