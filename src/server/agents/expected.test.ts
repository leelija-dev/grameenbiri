import { describe, expect, it } from "vitest";

import { nextAgentCode } from "@/server/agents";

import { expectedBiriFromTotals, limitingExpected } from "./expected";

/**
 * Pure pieces of the agents' numbers: the limiting-material estimator, the
 * cumulative "expected finished product" formula (the /agents column AND the
 * entry form's live readout both run on it) and the sequential `AG-###`
 * handle generator. No database - the DB-shaped bulk fetch is
 * expectedBiriForAgents.
 */

describe("limitingExpected (estimate from materials provided)", () => {
  it("uses the limiting material", () => {
    // tobacco 5000g @ 0.28/g -> 17,857 biri; filter 2000g @ 0.05/g -> 40,000
    // the tobacco runs out first -> estimate = 5000 / 0.28
    expect(
      limitingExpected([
        { provided: 5000, rate: 0.28 },
        { provided: 2000, rate: 0.05 },
      ]),
    ).toBe(17857.143);
  });

  it("ignores materials with zero provided (not yet tracked)", () => {
    // only tobacco provided -> its own estimate, not 0
    expect(
      limitingExpected([
        { provided: 5000, rate: 0.28 },
        { provided: 0, rate: 0.05 },
      ]),
    ).toBe(17857.143);
  });

  it("returns 0 when nothing was provided or no rate is set", () => {
    expect(limitingExpected([])).toBe(0);
    expect(limitingExpected([{ provided: 0, rate: 0.28 }])).toBe(0);
    expect(limitingExpected([{ provided: 5000, rate: 0 }])).toBe(0);
  });
});

describe("nextAgentCode", () => {
  it("starts at AG-001 on an empty catalog", () => {
    expect(nextAgentCode([])).toBe("AG-001");
  });

  it("continues from the highest AG-### in use", () => {
    expect(nextAgentCode(["AG-001", "AG-002", "AG-010"])).toBe("AG-011");
  });

  it("ignores hand-entered codes that are not AG-<number>", () => {
    // Legacy/seed codes must never be parsed into the sequence (and never
    // collide with it: they are not AG-### either).
    expect(nextAgentCode(["SVC-AG-01", "E2E-AG-1", "AG-x", "12"])).toBe("AG-001");
  });

  it("widens past 999 without losing the sequence", () => {
    expect(nextAgentCode(["AG-999"])).toBe("AG-1000");
    expect(nextAgentCode(["AG-1000", "AG-002"])).toBe("AG-1001");
  });
});

describe("expectedBiriFromTotals", () => {
  const tobacco = { stockItemId: "tobacco", rate: 0.5 };

  it("is null when nothing was given and nothing came back", () => {
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 0 }], 0)).toBeNull();
    expect(expectedBiriFromTotals([], 0)).toBeNull();
  });

  it("divides the limiting material by consumptionPerPic", () => {
    // 1000 g tobacco at 0.5 g/biri -> 2000 biri expected, none back yet.
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 1000 }], 0)).toBe(2000);
  });

  it("takes the MINIMUM across materials (the one that runs out first)", () => {
    const rows = [
      { stockItemId: "tobacco", provided: 1000, rate: 0.5 }, // 2000
      { stockItemId: "filter", provided: 300, rate: 0.25 }, // 1200 -> limits
    ];
    expect(expectedBiriFromTotals(rows, 0)).toBe(1200);
  });

  it("subtracts the biri already received", () => {
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 1000 }], 1500)).toBe(500);
  });

  it("subtracts scrap with the same weight as net (received = net + scrap)", () => {
    // 1000 g @ 0.5 -> 2000 biri of material headroom; the day came back as
    // 1400 standard + 600 off-quality. Both are delivered product that ate
    // material, so 1400 + 600 = 2000 -> exactly 0 left. (Scrap paying 0 is
    // formulas.ts's hapta rule, not this column's business.)
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 1000 }], 1400 + 600)).toBe(0);
  });

  it("treats a scrap-only agent as data (negative), never as 'no data'", () => {
    // Nothing standard came back, only 100 scrap against spent material:
    // a real negative, not the "—" placeholder.
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 0 }], 100)).toBe(-100);
  });

  it("goes negative (unclamped) when more biri came back than expected", () => {
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 1000 }], 2500)).toBe(-500);
  });

  it("counts a pure over-delivery as data, not as 'no data'", () => {
    // Material already fully consumed (provided spent down to 0) but biri
    // still came back: a real negative, never the "—" placeholder.
    expect(expectedBiriFromTotals([{ ...tobacco, provided: 0 }], 120)).toBe(-120);
  });

  it("ignores materials with no rate (no conversion path)", () => {
    expect(expectedBiriFromTotals([{ stockItemId: "x", provided: 500, rate: 0 }], 0)).toBe(0);
  });

  it("rounds to 3 decimals (DECIMAL 18,3)", () => {
    expect(expectedBiriFromTotals([{ stockItemId: "x", provided: 10, rate: 3 }], 0)).toBe(3.333);
  });
});
