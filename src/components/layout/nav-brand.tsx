import { cn } from "cn";
import Image from "next/image";
import Link from "next/link";

import { GrameenBiriMark } from "../brand/grameenbiri-mark";

type NavBrandProps = {
  href?: string;
  /** Mark only — for the collapsed rail and compact headers. */
  compact?: boolean;
  className?: string;
  onNavigate?: () => void;
  /** Brand name override (Platform Settings → platform_name). */
  name?: string;
  /** Uploaded logo (Platform Settings); falls back to the hex mark. */
  logoSrc?: string | null;
};

function NavBrand({ href, compact = false, className, onNavigate, name, logoSrc }: NavBrandProps) {
  const label = name || "Grameen Biri";
  const content = (
    <>
      {/* Decorative: the wrapping link (or surrounding chrome) is labelled. */}
      {logoSrc ? (
        <Image
          src={logoSrc}
          alt=""
          width={28}
          height={28}
          unoptimized
          className="size-7 shrink-0 object-contain"
          aria-hidden="true"
        />
      ) : (
        <GrameenBiriMark
          size={28}
          className="shrink-0"
          aria-hidden="true"
          role="presentation"
          aria-label={undefined}
        />
      )}
      {!compact ? (
        <span className="truncate text-lg font-semibold tracking-tight text-foreground">
          {label}
        </span>
      ) : null}
    </>
  );

  return (
    <div className={cn("flex min-w-0 items-center", className)}>
      {href ? (
        <Link
          href={href}
          onClick={onNavigate}
          aria-label={`${label} home`}
          className="flex min-w-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {content}
        </Link>
      ) : (
        <div className="flex min-w-0 items-center gap-2.5">{content}</div>
      )}
    </div>
  );
}

export type { NavBrandProps };
export { NavBrand };
