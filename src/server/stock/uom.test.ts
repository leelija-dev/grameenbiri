import { describe, expect, it } from "vitest";

import { convertQty, roundQty, sumMixedToBase, uomsForItem, type ConversionEdge } from "./uom";

const gram = { id: "u-gram", code: "gram" };
const pic = { id: "u-pic", code: "pic" };
const packet = { id: "u-packet", code: "packet" };
const bag = { id: "u-bag", code: "bag" };
const ALL = [gram, pic, packet, bag];

// Global: 1 packet = 14 pic, 1 bag = 20 packets.
const global: ConversionEdge[] = [
  { stockItemId: null, fromUomId: "u-packet", toUomId: "u-pic", factor: 14 },
  { stockItemId: null, fromUomId: "u-bag", toUomId: "u-packet", factor: 20 },
];

describe("convertQty", () => {
  it("returns the same value when from == to", () => {
    expect(convertQty(123.456, "u-gram", "u-gram", "i1", [], [])).toBe(123.456);
  });

  it("converts along a single edge", () => {
    expect(convertQty(3, "u-packet", "u-pic", "i1", global, [])).toBe(42);
  });

  it("converts in reverse using the inverse factor", () => {
    expect(convertQty(280, "u-pic", "u-packet", "i1", global, [])).toBe(20);
  });

  it("chains bag -> packet -> pic", () => {
    expect(convertQty(1, "u-bag", "u-pic", "i1", global, [])).toBe(280);
    expect(convertQty(2, "u-bag", "u-pic", "i1", global, [])).toBe(560);
  });

  it("chains in reverse: pic -> bag", () => {
    expect(convertQty(560, "u-pic", "u-bag", "i1", global, [])).toBe(2);
  });

  it("prefers item-specific edges over global (Packet B = 10 pic)", () => {
    const itemEdges: ConversionEdge[] = [
      { stockItemId: "i2", fromUomId: "u-packet", toUomId: "u-pic", factor: 10 },
    ];
    expect(convertQty(1, "u-packet", "u-pic", "i2", global, itemEdges)).toBe(10);
    // another item still uses the global factor
    expect(convertQty(1, "u-packet", "u-pic", "i3", global, itemEdges)).toBe(14);
  });

  it("returns null when no path exists", () => {
    expect(convertQty(1, "u-gram", "u-bag", "i1", global, [])).toBeNull();
  });

  it("rounds to storage precision (3 dp)", () => {
    expect(
      convertQty(1, "u-packet", "u-gram", "i1", [
        { stockItemId: null, fromUomId: "u-packet", toUomId: "u-gram", factor: 0.3333333 },
      ], []),
    ).toBe(0.333);
  });
});

describe("sumMixedToBase", () => {
  it("sums mixed UoM lines into the base unit", () => {
    const result = sumMixedToBase(
      [
        { uomId: "u-bag", qty: 2 },
        { uomId: "u-gram", qty: 300 },
      ],
      "u-gram",
      "i1",
      [
        { stockItemId: null, fromUomId: "u-bag", toUomId: "u-gram", factor: 1000 },
      ],
      [],
    );
    expect(result).toEqual({
      total: 2300,
      perLine: [
        { uomId: "u-bag", qty: 2, baseQty: 2000 },
        { uomId: "u-gram", qty: 300, baseQty: 300 },
      ],
    });
  });

  it("errors on an unconvertible line", () => {
    const result = sumMixedToBase([{ uomId: "u-gram", qty: 5 }], "u-bag", "i1", [], []);
    expect(result).toEqual({ error: "no_path:u-gram" });
  });

  it("errors when all lines are zero", () => {
    const result = sumMixedToBase([{ uomId: "u-gram", qty: 0 }], "u-gram", "i1", [], []);
    expect(result).toEqual({ error: "empty" });
  });

  // Regression: Number("৭") is NaN, and NaN fails every comparison
  // (NaN === 0 is false), so an unguarded NaN skipped the zero-continue,
  // poisoned `total`, and reached MariaDB as NULL -> 1048 -> HTTP 500.
  it("rejects a NaN line instead of poisoning the total", () => {
    const result = sumMixedToBase(
      [
        { uomId: "u-gram", qty: 7 },
        { uomId: "u-gram", qty: Number.NaN },
      ],
      "u-gram",
      "i1",
      [],
      [],
    );
    expect(result).toEqual({ error: "bad_qty" });
  });

  it("rejects Infinity", () => {
    const result = sumMixedToBase(
      [{ uomId: "u-gram", qty: Number.POSITIVE_INFINITY }],
      "u-gram",
      "i1",
      [],
      [],
    );
    expect(result).toEqual({ error: "bad_qty" });
  });
});

describe("uomsForItem", () => {
  it("includes the base and everything reachable by chain", () => {
    const result = uomsForItem("i1", "u-bag", ALL, global, []);
    expect(result.map((u) => u.id).sort()).toEqual(["u-bag", "u-packet", "u-pic"]);
  });

  it("excludes unreachable UoMs", () => {
    const result = uomsForItem("i1", "u-gram", ALL, global, []);
    expect(result.map((u) => u.id)).toEqual(["u-gram"]);
  });
});

describe("roundQty", () => {
  it("rounds to 3 decimals", () => {
    expect(roundQty(1.23456)).toBe(1.235);
    expect(roundQty(1.2)).toBe(1.2);
  });
});
