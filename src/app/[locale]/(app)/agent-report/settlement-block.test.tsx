// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SettlementResult } from "@/server/agents/settlement";

import { SettlementBlock } from "./settlement-block";

/**
 * The settlement/dues visual that moved off the entry page (client request
 * 2026-12-19): the block must always show the statement numbers, offer the
 * Settle action only to `agent.settlement_write` holders, and swap that
 * button for the already-settled badge once a snapshot exists.
 *
 * Labels come from next-intl's mocked getTranslations (key identity), so a
 * missing key can never make an assertion pass vacuously. The client hooks
 * (Num's useLocale, the settle dialog's useTranslations) are mocked too:
 * `next-intl`'s node-condition export has no NextIntlClientProvider.
 */
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

const base: SettlementResult = {
  agentId: "a1",
  weekStart: "2026-12-07",
  weekEnd: "2026-12-13",
  recordId: "r1",
  expectedBiri: 4545.455,
  actualBiri: 1000,
  scrapBiri: 100,
  carryInShortfall: 0,
  shortfall: 3545.455,
  carryOutShortfall: 3545.455,
  excessBiri: 0,
  hapta: 180,
  dues: -180,
  sentQty: 2000,
  rate: 0.18,
  materials: [
    { stockItemId: "i1", code: "RAW-1", provided: 2000, rate: 0.44, expected: 4545.455 },
  ],
  alreadySettled: false,
};

async function renderBlock(overrides: Partial<SettlementResult> = {}, canSettle = true) {
  const ui = await SettlementBlock({
    settlement: { ...base, ...overrides },
    agentId: "a1",
    from: "2026-12-07",
    to: "2026-12-13",
    canSettle,
  });
  return render(ui);
}

describe("SettlementBlock", () => {
  it("shows the statement heading, every stat and the estimate table", async () => {
    await renderBlock();

    expect(screen.getByText("statementTitle")).toBeInTheDocument();

    for (const key of [
      "settlementExpected",
      "settlementActual",
      "settlementScrap",
      "settlementCarryIn",
      "settlementShortfall",
      "settlementExcess",
      "settlementHapta",
      "settlementDues",
    ]) {
      expect(screen.getByText(key), key).toBeInTheDocument();
    }

    // Estimate table: the limiting-material row with its code.
    expect(screen.getByText("estDetail")).toBeInTheDocument();
    expect(screen.getByText("RAW-1")).toBeInTheDocument();
    // The estimate appears twice: the Expected stat and the table cell.
    expect(screen.getAllByText("4,545.455")).toHaveLength(2);
  });

  it("offers the settle action to a holder of agent.settlement_write", async () => {
    await renderBlock();
    expect(screen.getByRole("button", { name: /settle/ })).toBeInTheDocument();
    expect(screen.queryByText("alreadySettled")).not.toBeInTheDocument();
  });

  it("swaps the button for the already-settled badge once snapshotted", async () => {
    await renderBlock({ alreadySettled: true });
    expect(screen.getByText("alreadySettled")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /settle/ })).not.toBeInTheDocument();
  });

  it("shows no settle affordance without the permission", async () => {
    await renderBlock({}, false);
    expect(screen.queryByRole("button", { name: /settle/ })).not.toBeInTheDocument();
    expect(screen.queryByText("alreadySettled")).not.toBeInTheDocument();
    // The numbers are still there: viewing is report.read, not settlement_write.
    expect(screen.getByText("settlementShortfall")).toBeInTheDocument();
  });
});
