import { describe, expect, it } from "vitest";

import { isUniqueViolation, nextSequentialCode } from "@/server/codes";

/**
 * The minting rule every generated code column shares (item, recipe,
 * warehouse, packaging agent - and AG-### through nextAgentCode).
 *
 * Pinned without a database: the helper is pure, the caller passes the codes
 * already in the table.
 */
describe("nextSequentialCode", () => {
  it("starts at PREFIX-001 on an empty catalog", () => {
    expect(nextSequentialCode([], "ITM")).toBe("ITM-001");
  });

  it("continues from the highest PREFIX-### in use", () => {
    expect(nextSequentialCode(["ITM-001", "ITM-002", "ITM-010"], "ITM")).toBe("ITM-011");
  });

  it("ignores codes that are not PREFIX-<number>", () => {
    // Hand-entered legacy codes, fixtures (SVC-…) and e2e rows (E2E-…) must
    // not be parsed - and cannot collide with a generated one either.
    expect(
      nextSequentialCode(["SVC-RAW-1", "E2E-RC1", "ITM-x", "12", "ITM-"], "ITM"),
    ).toBe("ITM-001");
  });

  it("takes part in the sequence when a legacy code matches the shape", () => {
    // A `WH-7` typed before the field became auto-generated IS a WH-<n> code:
    // skipping it would mint WH-008 only by luck and WH-007 would collide.
    expect(nextSequentialCode(["WH-7", "WH-002"], "WH")).toBe("WH-008");
  });

  it("widens past 999 instead of wrapping", () => {
    expect(nextSequentialCode(["ITM-999"], "ITM")).toBe("ITM-1000");
    expect(nextSequentialCode(["ITM-1000", "ITM-002"], "ITM")).toBe("ITM-1001");
  });

  it("scopes the scan to the requested prefix", () => {
    expect(nextSequentialCode(["AG-999", "PA-999"], "ITM")).toBe("ITM-001");
  });
});

describe("isUniqueViolation", () => {
  it("recognises Prisma's P2002", () => {
    expect(isUniqueViolation({ code: "P2002" })).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isUniqueViolation({ code: "P2025" })).toBe(false);
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});
