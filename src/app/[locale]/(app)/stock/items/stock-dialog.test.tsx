// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { StockDialog } from "./stock-dialog";

/**
 * The modal's form wiring.
 *
 * The cell shows the TOTAL across active warehouses; the modal posts one
 * warehouseId/qty pair per row. That pairing is the load-bearing detail:
 * the action reads two parallel getAll() arrays indexed into each other, so
 * a name typo would silently set the WRONG warehouse's stock.
 */

// The server action is a form target only; running it is the service suite's job.
vi.mock("./actions", () => ({ setItemStockAction: vi.fn() }));

const ITEM = { id: "i1", code: "RAW-1", nameEn: "Raw Tobacco" };
const WAREHOUSES = [
  { warehouseId: "w1", code: "WH-1", quantity: 800 },
  { warehouseId: "w2", code: "WH-2", quantity: 120 },
];

function Dialog(props: Partial<Parameters<typeof StockDialog>[0]> = {}) {
  return <StockDialog item={ITEM} uomCode="gram" total={920} warehouses={WAREHOUSES} {...props} />;
}

const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: /920/ }));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("StockDialog", () => {
  it("offers the total as the clickable cell value", () => {
    render(<Dialog />);
    expect(screen.getByRole("button", { name: /920/ })).toBeInTheDocument();
  });

  it("prefills one input per warehouse with its current balance", async () => {
    const user = userEvent.setup();
    render(<Dialog />);
    await openDialog(user);

    expect(screen.getByLabelText("WH-1")).toHaveValue("800");
    expect(screen.getByLabelText("WH-2")).toHaveValue("120");
    // Base-unit hint: quantities are typed in the item's own unit.
    expect(screen.getByText(/in gram/)).toBeInTheDocument();
  });

  it("pairs each qty with ITS OWN warehouse in the submitted FormData", async () => {
    const user = userEvent.setup();
    render(<Dialog />);
    await openDialog(user);

    // Edit ONE row: the arrays must stay index-aligned after typing.
    await user.clear(screen.getByLabelText("WH-2"));
    await user.type(screen.getByLabelText("WH-2"), "55");

    const form = document.querySelector("form");
    expect(form).not.toBeNull();
    const fd = new FormData(form as HTMLFormElement);

    expect(fd.get("stockItemId")).toBe("i1");
    expect(fd.getAll("warehouseId")).toEqual(["w1", "w2"]);
    expect(fd.getAll("qty")).toEqual(["800", "55"]);
  });

  it("requires every quantity, so a cleared field cannot submit as zero", async () => {
    const user = userEvent.setup();
    render(<Dialog />);
    await openDialog(user);

    expect(screen.getByLabelText("WH-1")).toBeRequired();
    expect(screen.getByLabelText("WH-2")).toBeRequired();
  });
});
