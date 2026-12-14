// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { Pagination } from "./pagination";

// The pager only needs two things from navigation: the current path (to build
// an absolute href) and a link that does not care about locale prefixing.
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: ComponentProps<"a"> & { children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => "/stock/movements",
}));

describe("Pagination", () => {
  it("renders nothing when everything fits on one page", () => {
    const { container } = render(
      <Pagination page={1} total={25} pageSize={25} params={{}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for an empty list", () => {
    const { container } = render(<Pagination page={1} total={0} pageSize={25} params={{}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("disables Previous on the first page and links to page 2", () => {
    render(<Pagination page={1} total={60} pageSize={25} params={{}} />);

    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    // Previous is not a link at all on page 1 - nothing to navigate to.
    expect(screen.queryByRole("link", { name: "Previous" })).not.toBeInTheDocument();
    expect(screen.getByText("Previous")).toHaveAttribute("aria-disabled");
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/stock/movements?page=2",
    );
  });

  it("links both ways from a middle page", () => {
    render(<Pagination page={2} total={60} pageSize={25} params={{}} />);

    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/stock/movements?page=1",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/stock/movements?page=3",
    );
  });

  it("disables Next on the last page", () => {
    render(<Pagination page={3} total={60} pageSize={25} params={{}} />);

    expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
    expect(screen.getByText("Next")).toHaveAttribute("aria-disabled");
  });

  it("carries every other query param across, so filters survive", () => {
    render(
      <Pagination page={1} total={60} pageSize={25} params={{ action: "login_failed", page: "1" }} />,
    );

    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/stock/movements?action=login_failed&page=2",
    );
  });

  it("uses a custom param key so two pagers on one page do not collide", () => {
    render(
      <Pagination
        page={2}
        total={60}
        pageSize={25}
        params={{ action: "login_failed", page: "4", bpage: "2" }}
        param="bpage"
      />,
    );

    // `page` (the OTHER list's pager) is left exactly as it was found.
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/stock/movements?action=login_failed&page=4&bpage=1",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/stock/movements?action=login_failed&page=4&bpage=3",
    );
  });

  it("clamps an out-of-range page instead of linking past the end", () => {
    render(<Pagination page={99} total={60} pageSize={25} params={{}} />);

    expect(screen.getByText("Page 3 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/stock/movements?page=2",
    );
  });
});
