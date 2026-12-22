import Image from "next/image";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  BRAND_BAND_PATH,
  BRAND_BIDI_PATH,
  BRAND_BIDI_TRANSFORM,
  BRAND_HEXAGON_PATH,
  GrameenBiriMark,
} from "../brand/grameenbiri-mark";

export interface AuthShellProps {
  /** Headline of the form column, e.g. "Sign in to Grameen Biri". */
  title: string;
  /** One line under the headline. */
  subtitle: string;
  /** Optional pill above the form, e.g. "Admin console". */
  badge?: string;
  /** Line under the footer divider. Defaults to "Powered by Grameen Biri". */
  footer?: ReactNode;
  /**
   * Tenant brand name for the hero (set only when the tenant is entitled to
   * white-label — the app resolves that). Absent means the Grameen Biri brand.
   */
  brandName?: string;
  /** Tenant logo; when absent the Grameen Biri mark is drawn instead. */
  brandLogoSrc?: string | null;
  /**
   * "default" centers the headline under an oversized mark and shows the
   * editorial hero. "start" is the forgot/reset look: left-aligned headline,
   * no mark in the form column, compact centered logo block on the left.
   */
  variant?: "default" | "start";
  /** Language picker slot (app supplies the wired component). */
  language?: ReactNode;
  children: ReactNode;
}

/**
 * The shared split-screen frame for every auth screen (sign in, register,
 * forgot password): brand hero on the left, form column on the right.
 *
 * Pages render this themselves (titles differ per screen) and only fill the
 * form column. The hero art is inline SVG - decorative, theme-aware, no asset.
 *
 * Layout notes:
 * - The hero drops below `lg` so phones get the full width for the form.
 * - The isometric extrusion of the mark is faked with offset stroke copies of
 *   the same paths `GrameenBiriMark` uses, so the art can never drift from the
 *   logo: it IS the logo, scaled up and deepened.
 */
export async function AuthShell({
  title,
  subtitle,
  badge,
  footer,
  brandName,
  brandLogoSrc,
  variant = "default",
  language,
  children,
}: AuthShellProps) {
  const t = await getTranslations("Auth");
  const start = variant === "start";
  const label = brandName || "Grameen Biri";
  // The extruded hero art IS the Grameen Biri mark, so it must not sit behind a
  // tenant's own brand (the ambient glows and accents stay).
  const showGrameenBiriArt = !brandName;

  /** Tenant logo when one is supplied, else the Grameen Biri mark — but a tenant
   *  without a logo shows its name alone rather than someone else's mark. */
  const mark = (size: number) => {
    if (brandLogoSrc) {
      return (
        <Image
          src={brandLogoSrc}
          alt=""
          width={size}
          height={size}
          unoptimized
          className="shrink-0 object-contain"
          aria-hidden="true"
        />
      );
    }
    if (brandName) return null;
    return <GrameenBiriMark size={size} title="Grameen Biri" />;
  };

  return (
    <div className="flex min-h-screen w-full bg-background">
      <aside
        className={`relative hidden w-1/2 shrink-0 overflow-hidden border-r border-border/60 lg:flex lg:flex-col lg:p-12 xl:p-16 ${
          start ? "lg:justify-center" : "lg:justify-between"
        }`}
      >
        <HeroArt showMark={showGrameenBiriArt} />

        {start ? (
          <div className="relative flex flex-col items-center gap-4 text-center">
            {mark(72)}
            <span className="text-3xl font-semibold tracking-tight text-foreground">{label}</span>
            <p className="max-w-md text-base text-muted-foreground">{t("heroTagline")}</p>
          </div>
        ) : (
          <>
            <div className="relative flex items-center gap-3">
              {mark(40)}
              <span className="text-2xl font-semibold tracking-tight text-foreground">{label}</span>
            </div>

            <div className="relative max-w-xl">
              <h2 className="text-4xl font-semibold leading-[1.15] tracking-tight text-foreground xl:text-5xl">
                {t("heroLine1")}
                <br />
                {t("heroLine2")}
              </h2>
              <p className="mt-5 text-base leading-relaxed text-muted-foreground">
                {t("heroBody")}
              </p>
            </div>
          </>
        )}
      </aside>

      <main className="flex min-h-screen flex-1 items-center justify-center px-6 py-12">
        <div className={`flex w-full max-w-lg flex-col ${start ? "" : "items-center"}`}>
          {language ? <div className="mb-6 flex w-full justify-end">{language}</div> : null}
          {start ? null : mark(72)}

          <h1
            className={`text-3xl font-semibold tracking-tight text-foreground ${
              start ? "" : "mt-6 text-center"
            }`}
          >
            {title}
          </h1>
          <p className={`mt-2 text-base text-muted-foreground ${start ? "" : "text-center"}`}>
            {subtitle}
          </p>

          {badge ? (
            <span
              className={`mt-4 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground ${
                start ? "" : "self-center"
              }`}
            >
              {badge}
            </span>
          ) : null}

          <div className="mt-8 w-full">{children}</div>

          <div className="mt-10 w-full">
            <div className="h-px w-full bg-border" />
            <div className="mt-6 text-center text-sm text-muted-foreground">
              {footer ?? (
                <a
                  href="https://leelija.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-4 hover:text-foreground hover:underline"
                >
                  {t("poweredBy")}
                </a>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

/** Depth offsets (back to front) of the extrusion copies of the hero mark. */
const EXTRUSION_LAYERS = [20, 17, 14, 11, 8, 5, 2, 0];

/**
 * Decorative hero artwork: the brand mark drawn huge and extruded, plus thin
 * diagonal accents. Purely `currentColor` + opacity so it adapts to the theme.
 *
 * `showMark` drops only the extruded mark (it is Grameen Biri's geometry); the
 * ambient glows and accents keep the composition alive for a tenant brand.
 */
function HeroArt({ showMark = true }: { showMark?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute top-1/4 left-1/2 size-[620px] -translate-x-1/3 rounded-full bg-primary/10 blur-3xl" />

      <svg
        aria-hidden="true"
        viewBox="0 0 800 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
      >
        <path
          d="M-60 320 L860 -20"
          stroke="currentColor"
          strokeWidth="1.5"
          className="text-primary/25"
        />
        <path
          d="M-60 720 L860 380"
          stroke="currentColor"
          strokeWidth="1.5"
          className="text-primary/20"
        />

        {showMark ? (
          <g transform="translate(120 150) scale(6.2) skewY(-6)">
            {EXTRUSION_LAYERS.map((depth) => (
              <g
                key={depth}
                transform={`translate(${depth * 0.45} ${depth * 0.7})`}
                fill="none"
                stroke="currentColor"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.25 + (20 - depth) * 0.03}
                className="text-primary/30"
              >
                <path d={BRAND_HEXAGON_PATH} />
                <g transform={BRAND_BIDI_TRANSFORM}>
                  <path d={BRAND_BIDI_PATH} />
                  <path d={BRAND_BAND_PATH} />
                </g>
              </g>
            ))}
          </g>
        ) : null}
      </svg>
    </div>
  );
}
