import { describe, expect, it } from "vitest";

import { computeFooter, recordCodeFor, weekBounds } from "./formulas";

describe("computeFooter", () => {
  // Numbers from the client's spreadsheet screenshots (PLAN §5.3).
  it("matches screenshot Sl. No. 04: hapta 46,368, DUE -20,091", () => {
    const f = computeFooter({
      entries: [
        { net: 55150, scrap: 2250 },
        { net: 28600, scrap: 1100 },
        { net: 34250, scrap: 1050 },
        { net: 27750, scrap: 1000 },
        { net: 29400, scrap: 1100 },
        { net: 45650, scrap: 1800 },
      ],
      materials: [],
      payments: [26277],
      prevDue: 0,
      payPerBiri: 0.21,
    });
    expect(f.netTotal).toBe(220800);
    expect(f.scrapTotal).toBe(8300);
    expect(f.hapta).toBe(46368); // 220800 × 0.21
    expect(f.totalPay).toBe(26277);
    expect(f.due).toBe(-20091); // 0 + 26277 - 46368  -> matches "DUE: -20,091"
  });

  it("matches screenshot Sl. No. 01: pay 83,700 - hapta 41,800.5 = 41,899.5 (displays 41,900)", () => {
    const f = computeFooter({
      entries: [{ net: 199050, scrap: 12900 }],
      materials: [],
      payments: [36200, 47500], // Pre Adv + 24-Nov
      prevDue: 0,
      payPerBiri: 0.21,
    });
    expect(f.hapta).toBe(41800.5);
    expect(f.totalPay).toBe(83700);
    expect(f.due).toBe(41899.5); // -> "ADV.: 41,900" when displayed rounded
    expect(f.scrapPct).toBe(6.0863); // 12900 / 211950
  });

  it("carries previous DUE across weeks (cumulative)", () => {
    const f = computeFooter({
      entries: [{ net: 10000, scrap: 0 }],
      materials: [],
      payments: [1000],
      prevDue: -500, // last week's shortfall
      payPerBiri: 0.21,
    });
    expect(f.hapta).toBe(2100);
    expect(f.due).toBe(-1600); // -500 + 1000 - 2100
  });

  it("scrapPct is 0 when there is no production", () => {
    const f = computeFooter({ entries: [], materials: [], payments: [], prevDue: 0, payPerBiri: 0.21 });
    expect(f.scrapPct).toBe(0);
    expect(f.due).toBe(0);
  });

  it("material footer: provided = opening + received, expense = total × rate (spreadsheet: 93,258)", () => {
    const f = computeFooter({
      entries: [{ net: 199050, scrap: 12900 }], // total 211,950
      materials: [
        // পাতা: opening 18,361 + পাওয়া 140,261, rate 0.44 g/biri
        { stockItemId: "leaf", opening: 18361, received: 140261, rate: 0.44 },
        // তামাক: rate 0.28 -> expense 59,346
        { stockItemId: "tobacco", opening: 47003, received: 91532, rate: 0.28 },
      ],
      payments: [],
      prevDue: 0,
      payPerBiri: 0.21,
    });
    const leaf = f.materials[0];
    expect(leaf.provided).toBe(158622); // 18,361 + 140,261
    expect(leaf.expense).toBe(93258); // 211,950 × 0.44  (spreadsheet value)
    expect(leaf.balance).toBe(65364); // provided - expense -> next opening

    const tobacco = f.materials[1];
    expect(tobacco.expense).toBe(59346); // 211,950 × 0.28 (spreadsheet value)
  });

  it("money rounds to 2dp, quantities to 3dp", () => {
    const f = computeFooter({
      entries: [{ net: 1, scrap: 0 }],
      materials: [{ stockItemId: "x", opening: 0, received: 0, rate: 0.3333333 }],
      payments: [10.005],
      prevDue: 0,
      payPerBiri: 0.111,
    });
    expect(f.hapta).toBe(0.11);
    expect(f.totalPay).toBe(10.01); // 10.005 -> 10.01 (half-up)
    expect(f.materials[0].expense).toBe(0.333);
  });
});

describe("weekBounds", () => {
  it("returns Mon-Sun for startDay=1", () => {
    // 2026-12-03 is a Thursday
    const { start, end } = weekBounds(new Date("2026-12-03T12:00:00Z"), 1);
    expect(start.toISOString().slice(0, 10)).toBe("2026-11-30"); // Monday
    expect(end.toISOString().slice(0, 10)).toBe("2026-12-06"); // Sunday
  });

  it("returns the same week when called on the start day", () => {
    const { start } = weekBounds(new Date("2026-11-30T00:00:00Z"), 1);
    expect(start.toISOString().slice(0, 10)).toBe("2026-11-30");
  });

  it("supports Sunday start (startDay=0)", () => {
    // Thursday -> nearest previous Sunday is 2026-11-29
    const { start, end } = weekBounds(new Date("2026-12-03T12:00:00Z"), 0);
    expect(start.toISOString().slice(0, 10)).toBe("2026-11-29");
    expect(end.toISOString().slice(0, 10)).toBe("2026-12-05");
  });
});

describe("recordCodeFor", () => {
  it("pads to two digits", () => {
    expect(recordCodeFor(0)).toBe("01");
    expect(recordCodeFor(9)).toBe("10");
    expect(recordCodeFor(54)).toBe("55");
  });
});
