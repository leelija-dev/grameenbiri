import type { SVGProps } from "react";

/**
 * The Grameen Biri brand mark: a rounded hexagon with an "E" cut into it.
 *
 * Inlined as SVG rather than shipped as an image so it stays crisp at any
 * size, inherits the theme colour, and adds no asset to the build.
 *
 * `width`/`height` are set as *attributes*, not just CSS: a bare `<svg>` with a
 * `viewBox` and no intrinsic size collapses to `width: 100%` in a flex column
 * and blows up to the container width. Attributes keep it bounded even if a
 * sizing utility is ever purged from the stylesheet.
 */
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
        <linearGradient id="grameenbiri-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#4F7DF9" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
      </defs>
      <g
        fill="none"
        stroke="url(#grameenbiri-mark)"
        strokeWidth="12.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Hexagon with the right side open. */}
        <path d="M82 22 L50 6 L12 27 L12 73 L50 94 L82 78" />
        {/* The middle stroke that turns the hexagon into an "E". */}
        <path d="M12 50 L62 50" />
      </g>
    </svg>
  );
}
