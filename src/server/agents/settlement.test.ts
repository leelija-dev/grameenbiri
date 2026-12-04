import { describe, expect, it } from "vitest";

import { foldShortfall, limitingExpected } from "./settlement";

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

describe("foldShortfall (weekly carry chain)", () => {
  it("carries an uncovered shortfall into the next week", () => {
    // week1: expected 1000, made 600 -> owe 400
    const { carryOut } = foldShortfall([{ expected: 1000, actual: 600 }]);
    expect(carryOut).toBe(400);
  });

  it("producing extra one week covers the previous debt first", () => {
    // week1: owe 400; week2: expected 1000, made 1500 -> 400 covered, 0 left
    const { carryOut } = foldShortfall([
      { expected: 1000, actual: 600 },
      { expected: 1000, actual: 1500 },
    ]);
    expect(carryOut).toBe(0);
  });

  it("debt grows when the agent keeps under-producing", () => {
    const { carryOut } = foldShortfall([
      { expected: 1000, actual: 600 }, // +400
      { expected: 1000, actual: 800 }, // +200 -> 600
    ]);
    expect(carryOut).toBe(600);
  });

  it("never goes negative", () => {
    const { carryOut } = foldShortfall([{ expected: 100, actual: 500 }]);
    expect(carryOut).toBe(0);
  });

  it("returns 0 for no weeks", () => {
    expect(foldShortfall([]).carryOut).toBe(0);
  });
});
