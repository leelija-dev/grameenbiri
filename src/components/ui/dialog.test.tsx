// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { cleanup, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Dialog, DialogContent } from "./dialog";

/**
 * Width contract for every dialog.
 *
 * `cn` MERGES same-group classes, so the old base pair
 * `w-full max-w-[calc(100%-2rem)]` lost its cap the moment a caller passed
 * `max-w-xl`: the merge emitted `w-full max-w-xl`, and under 576px every
 * dialog went full-bleed with its content clipped at the screen edge.
 * `w-*` and `max-w-*` are different groups, so expressing the viewport margin
 * as a WIDTH makes it survive any caller - which is what these tests pin.
 */
function renderContent(className?: string) {
  // The loop below renders several times in one test; without this the query
  // would keep returning the FIRST dialog instead of the one just rendered.
  cleanup();
  render(
    <Dialog open>
      <DialogContent className={className}>body</DialogContent>
    </Dialog>,
  );
  const el = document.querySelector('[data-slot="dialog-content"]');
  if (!el) throw new Error("dialog content did not render");
  return el as HTMLElement;
}

describe("DialogContent width", () => {
  it("keeps the viewport margin even when the caller sets its own max-w", () => {
    const { className } = renderContent("max-w-xl");

    expect(className).toContain("w-[calc(100%-2rem)]");
    // The bug: `w-full` is what made it full-bleed once the cap was merged away.
    expect(className).not.toMatch(/\bw-full\b/);
    // The caller's design width still has to apply on desktop.
    expect(className).toContain("max-w-xl");
  });

  it("survives every width a caller actually uses", () => {
    for (const width of ["max-w-sm", "max-w-md", "max-w-lg", "max-w-xl", "max-w-2xl"]) {
      const { className } = renderContent(width);
      expect(className, width).toContain("w-[calc(100%-2rem)]");
      expect(className, width).not.toMatch(/\bw-full\b/);
      expect(className, width).toContain(width);
    }
  });

  it("sizes its single column from 0 so wide content cannot widen the box", () => {
    // An implicit `auto` column takes min-content, so a long <select> option
    // pushed the whole form - including the submit button - off screen.
    const { className } = renderContent();
    expect(className).toContain("grid-cols-[minmax(0,1fr)]");
  });

  it("lets every child shrink instead of blowing the box out", () => {
    // The column cap alone is not enough: grid/flex children default to
    // `min-width:auto`, so a child wider than its cell (the recipe ratio row,
    // 46px over at 360px) still overflows the dialog. This is the guard for
    // that second mechanism.
    const { className } = renderContent();
    expect(className).toContain("[&>*]:min-w-0");
  });

  it("caps its height so a tall form scrolls instead of being clipped", () => {
    const { className } = renderContent();
    expect(className).toContain("max-h-[calc(100dvh-2rem)]");
    expect(className).toContain("overflow-y-auto");
  });
});
