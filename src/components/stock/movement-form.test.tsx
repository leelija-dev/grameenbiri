// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MovementForm } from "./movement-form";

/**
 * Live preview math (PLAN M3): mixed-UoM lines are summed to the item's base
 * UoM CLIENT-SIDE for the preview only - the server recomputes and owns the
 * transaction. What matters here is that the preview never lies: direction
 * (in/out/signed), the per-warehouse balance lookup, insufficient stock, and
 * Bengali-digit input all have to agree with what the server will do.
 */

// The server action is a form target only; submitting is E2E's job.
const recordMovementAction = vi.fn();

const UOMS = [
  { id: "u-g", code: "g" },
  { id: "u-bag", code: "bag" },
  { id: "u-packet", code: "packet" }, // no edge from the base -> unreachable
];

const EDGES = [{ stockItemId: null, fromUomId: "u-bag", toUomId: "u-g", factor: 1000 }];

const ITEMS = [
  { id: "i1", code: "RAW-1", nameEn: "Raw Tobacco", uomId: "u-g" },
  { id: "i2", code: "RAW-2", nameEn: "Raw Leaf", uomId: "u-g" },
];

const WAREHOUSES = [
  { id: "w1", code: "WH-1" },
  { id: "w2", code: "WH-2" },
];

const BALANCES: Record<string, number> = { "i1>w1": 100, "i1>w2": 40, "i2>w1": 500 };

function Form(overrides: Partial<Parameters<typeof MovementForm>[0]> = {}) {
  return (
    <MovementForm
      items={ITEMS}
      warehouses={WAREHOUSES}
      uoms={UOMS}
      edges={EDGES}
      balances={BALANCES}
      action={recordMovementAction}
      {...overrides}
    />
  );
}

const kindSelect = () => screen.getByLabelText("Movement type");
const qtyInputs = () => screen.getAllByLabelText("Qty");
const uomSelects = () => screen.getAllByLabelText("Unit");
const submit = () => screen.getByRole("button", { name: "Record movement" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("field rendering", () => {
  it("offers every movement kind, both items and both warehouses", () => {
    render(<Form />);

    const kinds = within(kindSelect())
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(kinds).toEqual([
      "opening", "purchase", "mix_in", "mix_out", "to_agent",
      "from_agent", "to_packaging", "return", "adjustment",
    ]);

    expect(within(screen.getByLabelText("Item")).getByRole("option", { name: /RAW-1/ })).toBeInTheDocument();
    expect(within(screen.getByLabelText("Warehouse")).getByRole("option", { name: "WH-2" })).toBeInTheDocument();
    expect(screen.getByLabelText("Date")).toBeInTheDocument();
    expect(screen.getByLabelText(/note/i)).toBeInTheDocument();
    // One quantity line to start with.
    expect(qtyInputs()).toHaveLength(1);
  });

  it("only offers UoMs reachable from the item's base unit", () => {
    render(<Form />);
    const options = within(uomSelects()[0])
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(options).toContain("u-g"); // base
    expect(options).toContain("u-bag"); // via the global bag -> g edge
    expect(options).not.toContain("u-packet"); // no conversion path
  });

  it("starts by asking for a quantity and keeps submit disabled", () => {
    render(<Form />);
    // Empty line parses to 0 -> sumMixedToBase reports "empty".
    expect(screen.getByText("Enter a quantity.")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("renders without crashing when the catalog is empty", () => {
    render(<Form items={[]} warehouses={[]} balances={{}} />);
    // No item -> no preview box at all (and no crash reading items[0]).
    expect(screen.queryByText("Balance now:")).not.toBeInTheDocument();
    expect(submit()).not.toBeDisabled();
  });
});

describe("live preview math", () => {
  it("adds for an inbound kind (purchase: balance + total)", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.type(qtyInputs()[0], "50");

    expect(screen.getByText("100")).toBeInTheDocument(); // balance now
    expect(screen.getByText("50")).toBeInTheDocument(); // summed total
    expect(screen.getByText("150")).toBeInTheDocument(); // after = 100 + 50
    expect(submit()).not.toBeDisabled();
  });

  it("reads the balance of the SELECTED warehouse, not the first one", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.selectOptions(screen.getByLabelText("Warehouse"), "w2");
    await user.type(qtyInputs()[0], "10");

    expect(screen.getByText("40")).toBeInTheDocument(); // i1>w2 balance
    expect(screen.getByText("50")).toBeInTheDocument(); // 40 + 10
  });

  it("subtracts for an outbound kind and blocks on insufficient stock", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.selectOptions(kindSelect(), "to_agent");
    await user.type(qtyInputs()[0], "300"); // balance is only 100

    expect(screen.getByText("100")).toBeInTheDocument(); // balance
    expect(screen.getByText("300")).toBeInTheDocument(); // total
    expect(screen.getByText("-200")).toBeInTheDocument(); // 100 - 300
    expect(screen.getByText("Insufficient stock for this movement.")).toBeInTheDocument();
    expect(screen.getByText("-200")).toHaveClass("text-destructive");
    expect(submit()).toBeDisabled();
  });

  it("allows an outbound movement that exactly drains the balance", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.selectOptions(kindSelect(), "mix_out");
    await user.type(qtyInputs()[0], "100"); // 100 - 100 = 0, not negative

    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.queryByText("Insufficient stock for this movement.")).not.toBeInTheDocument();
    expect(submit()).not.toBeDisabled();
  });

  it("treats adjustment as signed: negative input reduces the balance", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.selectOptions(kindSelect(), "adjustment");
    await user.type(qtyInputs()[0], "-200");

    // Signed adds: 100 + (-200) = -100. Negative, but NOT insufficient -
    // only outbound movements can oversell, corrections may go below zero.
    expect(screen.getByText("-100")).toBeInTheDocument();
    expect(screen.queryByText("Insufficient stock for this movement.")).not.toBeInTheDocument();
    expect(submit()).not.toBeDisabled();
  });

  it("accepts Bengali digits typed by staff", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.type(qtyInputs()[0], "৫০"); // 50 in Bengali numerals

    expect(screen.getByText("50")).toBeInTheDocument(); // parsed
    expect(screen.getByText("150")).toBeInTheDocument(); // 100 + 50
  });

  it("rejects junk input with the bad-quantity message", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.type(qtyInputs()[0], "Infinity"); // parses, but is not finite

    expect(screen.getByText("Quantity must be non-zero.")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });
});

describe("mixed-UoM lines", () => {
  it("sums lines in different units into the base unit", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.click(screen.getByRole("button", { name: /add unit line/i }));
    expect(qtyInputs()).toHaveLength(2);

    await user.selectOptions(uomSelects()[0], "u-bag");
    await user.type(qtyInputs()[0], "2"); // 2 bag = 2000 g
    await user.type(qtyInputs()[1], "300"); // base unit, no conversion

    expect(screen.getByText("2,300")).toBeInTheDocument(); // summed total
    expect(screen.getByText("2,400")).toBeInTheDocument(); // 100 + 2300
  });

  it("removes a line again, but never the last one", async () => {
    const user = userEvent.setup();
    render(<Form />);

    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /add unit line/i }));
    expect(qtyInputs()).toHaveLength(2);
    // One Remove per line; both disappear only when a single line is left.
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(2);

    await user.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    expect(qtyInputs()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("resets the lines when the item changes", async () => {
    const user = userEvent.setup();
    render(<Form />);

    await user.click(screen.getByRole("button", { name: /add unit line/i }));
    await user.type(qtyInputs()[0], "50");
    expect(qtyInputs()).toHaveLength(2);

    await user.selectOptions(screen.getByLabelText("Item"), "i2");

    // Back to one empty line in the NEW item's base unit.
    expect(qtyInputs()).toHaveLength(1);
    expect(qtyInputs()[0]).toHaveValue("");
    expect(screen.getByText("Enter a quantity.")).toBeInTheDocument();
  });
});
