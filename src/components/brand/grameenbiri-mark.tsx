import type { SVGProps } from "react";

/**
 * The Grameen Biri brand mark: a gradient-filled hexagon with a white bidi
 * (hand-rolled cigarette) laid across it on the diagonal, tied by a band.
 *
 * Inlined as SVG rather than shipped as an image so it stays crisp at any
 * size, adds no asset to the build, and keeps the geometry in one place (the
 * `BRAND_*` path constants below are exported for reuse, e.g. by tooling that
 * must match this art).
 *
 * `width`/`height` are set as *attributes*, not just CSS: a bare `<svg>` with a
 * `viewBox` and no intrinsic size collapses to `width: 100%` in a flex column
 * and blows up to the container width. Attributes keep it bounded even if a
 * sizing utility is ever purged from the stylesheet.
 */

/** Outer hexagon of the mark (100×100 viewBox). */
export const BRAND_HEXAGON_PATH = "M50 3 L90.7 26.5 V73.5 L50 97 L9.3 73.5 V26.5 Z";
/** The bidi body: a tapered strip, drawn upright then rotated onto the diagonal. */
export const BRAND_BIDI_PATH = "M39 18H61L56 82H44Z";
/** The tie band across the bidi (blue over the white body). */
export const BRAND_BAND_PATH = "M36 62H64";
/** Rotation that lays the bidi across the hexagon. */
export const BRAND_BIDI_TRANSFORM = "rotate(45 50 50)";

export function GrameenBiriMark({
  title,
  size = 88,
  ...props
}: SVGProps<SVGSVGElement> & { title?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      role="img"
      aria-label={title ?? "Grameen Biri"}
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <defs>
        <linearGradient
          id="grameenbiri-mark"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="0"
          x2="100"
          y2="100"
        >
          <stop offset="0" stopColor="#4F7DF9" />
          <stop offset="1" stopColor="#2563EB" />
        </linearGradient>
      </defs>
      <path
        d={BRAND_HEXAGON_PATH}
        fill="url(#grameenbiri-mark)"
        stroke="url(#grameenbiri-mark)"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <g transform={BRAND_BIDI_TRANSFORM}>
        <path d={BRAND_BIDI_PATH} fill="#fff" />
        <path d={BRAND_BAND_PATH} stroke="url(#grameenbiri-mark)" strokeWidth="7" />
      </g>
    </svg>
  );
}
