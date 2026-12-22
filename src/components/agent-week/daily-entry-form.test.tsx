// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { DailyEntryForm, type EditEntry } from "./daily-entry-form";

/**
 * LIVE "Expected finished product" readout (client request 2026-12-22): the
 * value beside Net must always equal what the /agents column will show AFTER
 * this entry saves - baseline + edited row's saved net − typed net - because
 * both read the same expected.ts source. What matters here: the subtraction
 * is live, Bengali digits parse, an empty agent reads "—", a would-be
 * overshoot goes red, and junk input never moves the figure.
 *
 * The server actions are form targets only; submitting is E2E's job.
 */
vi.mock("@/app/[locale]/(app)/agents/actions", () => ({
  saveEntriesAction: vi.fn(),
  deleteEntryAction: vi.fn(),
}));

// Cancel only needs an anchor that survives without the app router.
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Num's useLocale needs a NextIntlClientProvider the test has not got;
// "en" keeps the assertions in Latin digits (bn digits are e2e/04's pin).
vi.mock("next-intl", () => ({ useLocale: () => "en" }));

const LABELS = {
  date: "Date",
  net: "Net",
  expected: "Expected finished product",
  scrap: "Scrap",
  note: "Note",
  save: "Save",
  saveEntry: "Save entry",
  delete: "Delete",
  cancel: "Cancel",
  warehouse: "Warehouse",
  biriItem: "Finished biri item",
  noBiriItem: "No finished-biri item exists yet.",
};

const EDIT: EditEntry = {
  entryId: "e1",
  dateIso: "2026-12-22",
  net: 1000,
  scrap: 100,
  note: null,
  warehouseId: null,
  biriItemId: null,
};

function Form(overrides: Partial<Parameters<typeof DailyEntryForm>[0]> = {}) {
  return (
    <DailyEntryForm
      agentId="ag1"
      returnTo="/agents/ag1"
      edit={null}
      canEdit
      warehouses={[{ id: "w1", code: "WH-1" }]}
      biriItems={[{ id: "f1", code: "E2E-BIRI" }]}
      expected={null}
      labels={LABELS}
      {...overrides}
    />
  );
}

const net = () => screen.getByLabelText("Net");

describe("live expected finished product", () => {
  it("shows the cumulative baseline before anything is typed", () => {
    render(<Form expected={2000} />);

    expect(screen.getByText("Expected finished product")).toBeInTheDocument();
    expect(screen.getByText("2,000")).toBeInTheDocument();
  });

  it("subtracts the net being typed, on every keystroke", async () => {
    const user = userEvent.setup();
    render(<Form expected={2000} />);

    await user.type(net(), "300");
    expect(screen.getByText("1,700")).toBeInTheDocument();

    await user.clear(net());
    await user.type(net(), "350");
    expect(screen.getByText("1,650")).toBeInTheDocument();
  });

  it("reads Bengali digits typed by staff", async () => {
    const user = userEvent.setup();
    render(<Form expected={2000} />);

    await user.type(net(), "৩০০"); // 300 in Bengali numerals
    expect(screen.getByText("1,700")).toBeInTheDocument();
  });

  it("adds the edited row's saved net back (the baseline already counts it)", async () => {
    const user = userEvent.setup();
    // Baseline 2000 INCLUDES this row's saved 1000, so re-typing 1000 must
    // land back on 2000 - not 1000 - and 1500 must read 1500.
    render(<Form expected={2000} edit={EDIT} />);
    expect(screen.getByText("2,000")).toBeInTheDocument();

    await user.clear(net());
    await user.type(net(), "1500");
    expect(screen.getByText("1,500")).toBeInTheDocument();
  });

  it("reads an empty agent as em-dash, matching the column", () => {
    render(<Form expected={null} />);

    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("goes red when this entry would overshoot the material given", async () => {
    const user = userEvent.setup();
    render(<Form expected={null} />);

    await user.type(net(), "100"); // no material given, 100 back -> -100
    const value = screen.getByText("-100");
    expect(value).toHaveClass("text-destructive");
  });

  it("ignores junk input instead of moving the figure", async () => {
    const user = userEvent.setup();
    render(<Form expected={2000} />);

    await user.type(net(), "abc");
    expect(screen.getByText("2,000")).toBeInTheDocument();
  });

  it("keeps the readout visible but inert for a read-only viewer", () => {
    render(<Form expected={2000} canEdit={false} />);

    expect(screen.getByText("2,000")).toBeInTheDocument();
    expect(net()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save entry" })).not.toBeInTheDocument();
  });
});
