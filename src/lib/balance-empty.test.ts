import { describe, expect, it } from "vitest";

import { balanceEmptyText, type BalanceSetup } from "./balance-empty";

const TEXTS = {
  warehouse: "NO_WAREHOUSE",
  none: "NO_ITEMS",
  kind: "NO_ITEMS_OF_KIND",
};

function setup(patch: Partial<BalanceSetup> = {}): BalanceSetup {
  return { hasWarehouse: true, itemCount: 3, kindCount: 1, ...patch };
}

describe("balanceEmptyText", () => {
  // The production bug (2026-12-24): one raw item + one warehouse existed and
  // the Product tab still said "No items yet - create items first." because
  // it filters kind = finished. The message has to name the real cause.
  it("blames the warehouse when there is none", () => {
    expect(balanceEmptyText(setup({ hasWarehouse: false, itemCount: 7, kindCount: 2 }), TEXTS)).toBe(
      "NO_WAREHOUSE",
    );
  });

  it("keeps the plain message when no item exists at all", () => {
    expect(balanceEmptyText(setup({ itemCount: 0, kindCount: 0 }), TEXTS)).toBe("NO_ITEMS");
  });

  it("blames the missing KIND when items exist but not of this menu's kind", () => {
    // Production's exact state: raw items present, no finished item.
    expect(balanceEmptyText(setup({ itemCount: 1, kindCount: 0 }), TEXTS)).toBe("NO_ITEMS_OF_KIND");
  });

  it("no warehouse wins even when items are missing too", () => {
    expect(balanceEmptyText(setup({ hasWarehouse: false, itemCount: 0, kindCount: 0 }), TEXTS)).toBe(
      "NO_WAREHOUSE",
    );
  });

  it("never returns undefined for a populated setup", () => {
    expect(balanceEmptyText(setup(), TEXTS)).toBe("NO_ITEMS_OF_KIND");
  });
});
