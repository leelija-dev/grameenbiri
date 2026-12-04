import { describe, expect, it } from "vitest";

import { computeBatchRequirements } from "./recipes";

describe("computeBatchRequirements", () => {
  it("splits input by ratio", () => {
    const r = computeBatchRequirements(
      [
        { stockItemId: "A", ratio: 60 },
        { stockItemId: "B", ratio: 40 },
      ],
      1000,
    );
    expect(r.get("A")).toBe(600);
    expect(r.get("B")).toBe(400);
  });

  it("sums exactly to input despite rounding", () => {
    const r = computeBatchRequirements(
      [
        { stockItemId: "A", ratio: 33.33 },
        { stockItemId: "B", ratio: 33.33 },
        { stockItemId: "C", ratio: 33.34 },
      ],
      100,
    );
    const sum = [...r.values()].reduce((a, b) => a + b, 0);
    expect(sum).toBe(100);
    // largest share rounds normally, remainder lands on the last item
    expect(r.get("A")).toBe(33.33);
    expect(r.get("B")).toBe(33.33);
    expect(r.get("C")).toBe(33.34);
  });

  it("handles a single-item recipe (100%)", () => {
    const r = computeBatchRequirements([{ stockItemId: "A", ratio: 100 }], 250.5);
    expect(r.get("A")).toBe(250.5);
    expect([...r.values()].reduce((a, b) => a + b, 0)).toBe(250.5);
  });

  it("rounds to 3 decimals (storage precision)", () => {
    const r = computeBatchRequirements(
      [
        { stockItemId: "A", ratio: 50 },
        { stockItemId: "B", ratio: 50 },
      ],
      10.005,
    );
    expect(r.get("A")).toBe(5.003); // round(10.005*0.5, 3) -> 5.003
    // float addition is not exact - assert at storage precision
    expect([...r.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(10.005, 3);
  });

  it("returns empty for no items", () => {
    expect(computeBatchRequirements([], 100).size).toBe(0);
  });
});
