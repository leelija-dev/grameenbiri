import { cn } from "cn";

type SpinnerProps = {
  /** Tailwind size classes (width/height). Default matches the template's panel spinner. */
  size?: string;
  className?: string;
};

/**
 * Segmented circular spinner (template loading animation): twelve radiating
 * segments with a fading opacity ramp, rotated by the built-in `animate-spin`.
 * Pure SVG + CSS — safe in Server Components; decorative only (callers own
 * `role="status"` / accessible labels).
 */
function Spinner({ size = "size-12", className }: SpinnerProps) {
  const segments = Array.from({ length: 12 }, (_, i) => i);
  return (
    <svg
      data-slot="spinner"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("shrink-0 animate-spin text-current", size, className)}
    >
      {segments.map((i) => (
        <rect
          key={i}
          x="11"
          y="1.5"
          width="2"
          height="5.5"
          rx="1"
          fill="currentColor"
          opacity={Number((1 - (i / 12) * 0.92).toFixed(2))}
          transform={`rotate(${i * 30} 12 12)`}
        />
      ))}
    </svg>
  );
}

export type { SpinnerProps };
export { Spinner };
