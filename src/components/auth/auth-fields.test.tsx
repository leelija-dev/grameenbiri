// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AuthPasswordField, RememberMeCheckbox } from "./auth-fields";

function passwordInput(): HTMLInputElement {
  const input = screen.getByLabelText("Password");
  expect(input.tagName).toBe("INPUT");
  return input as HTMLInputElement;
}

describe("AuthPasswordField visibility toggle", () => {
  it("starts masked", () => {
    render(<AuthPasswordField />);
    expect(passwordInput()).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Show password" })).toBeInTheDocument();
  });

  it("reveals the value on the first click and hides it on the second", () => {
    render(<AuthPasswordField />);

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(passwordInput()).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(passwordInput()).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Show password" })).toBeInTheDocument();
  });

  it("keeps what the user typed across toggles", () => {
    render(<AuthPasswordField />);
    const input = passwordInput();

    fireEvent.change(input, { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));

    expect(input).toHaveValue("hunter2");
  });

  it("does not submit the surrounding form - it is type=button", () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form action={onSubmit as unknown as () => void}>
        <AuthPasswordField />
      </form>,
    );

    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle).toHaveAttribute("type", "button");

    fireEvent.click(toggle);
    expect(passwordInput()).toHaveAttribute("type", "text");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps focus in the input when the toggle is pressed", () => {
    render(<AuthPasswordField />);
    const input = passwordInput();
    input.focus();

    const toggle = screen.getByRole("button", { name: "Show password" });
    fireEvent.mouseDown(toggle);
    fireEvent.click(toggle);

    expect(input).toHaveFocus();
    expect(passwordInput()).toHaveAttribute("type", "text");
  });
});

describe("RememberMeCheckbox form semantics", () => {
  it("submits nothing unchecked and remember=1 checked, toggled via the label", () => {
    const { container } = render(
      <form>
        <RememberMeCheckbox />
      </form>,
    );
    const form = container.querySelector("form");
    expect(form).not.toBeNull();

    expect(new FormData(form as HTMLFormElement).get("remember")).toBeNull();

    fireEvent.click(screen.getByText("Remember me"));
    expect(screen.getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
    expect(new FormData(form as HTMLFormElement).get("remember")).toBe("1");

    fireEvent.click(screen.getByText("Remember me"));
    expect(screen.getByRole("checkbox")).toHaveAttribute("aria-checked", "false");
    expect(new FormData(form as HTMLFormElement).get("remember")).toBeNull();
  });
});
