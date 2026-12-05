import { describe, expect, it } from "vitest";

import { formatNum, parseNum } from "@/lib/format";

describe("parseNum", () => {
  it("parses Latin digits", () => {
    expect(parseNum("1234.5")).toBe(1234.5);
    expect(parseNum("0")).toBe(0);
  });

  // The core P8 requirement: staff type Bengali digits on their phones.
  it("parses Bengali digits (the whole point)", () => {
    expect(parseNum("৭")).toBe(7);
    expect(parseNum("১২৩৪")).toBe(1234);
    expect(parseNum("১২৩.৪৫")).toBe(123.45);
    expect(parseNum("০")).toBe(0);
  });

  it("accepts thousands separators", () => {
    expect(parseNum("1,234")).toBe(1234);
    expect(parseNum("১,২৩৪")).toBe(1234);
  });

  it("returns NaN for junk so callers can reject it (never 0 silently)", () => {
    expect(parseNum("abc")).toBeNaN();
    expect(parseNum("")).toBeNaN();
    expect(parseNum("৳")).toBeNaN();
  });
});

describe("formatNum", () => {
  it("keeps Latin digits for en", () => {
    expect(formatNum(3000, "en")).toBe("3,000");
    expect(formatNum(-130, "en")).toBe("-130");
    expect(formatNum(630, "en")).toBe("630");
  });

  it("converts to Bengali digits for bn, keeping grouping", () => {
    expect(formatNum(3000, "bn")).toBe("৩,০০০");
    expect(formatNum(-130, "bn")).toBe("-১৩০");
    expect(formatNum(630, "bn")).toBe("৬৩০");
    expect(formatNum(0, "bn")).toBe("০");
  });

  it("round-trips: parse(format(x)) === x", () => {
    for (const n of [0, 7, 130, 1234.5, 3000]) {
      expect(parseNum(formatNum(n, "bn"))).toBe(n);
      expect(parseNum(formatNum(n, "en"))).toBe(n);
    }
  });
});
