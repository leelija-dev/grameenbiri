import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Card, CardContent } from "../ui/card";

type StatCardTrend = "up" | "down" | "neutral";
type StatCardBarTone = "success" | "info" | "warning" | "destructive";

type StatCardProps = {
  label: ReactNode;
  value: ReactNode;
  icon?: LucideIcon;
  hint?: ReactNode;
  trend?: StatCardTrend;
  /**
   * Relative change in percent (sign included). Passing it switches the card
   * to the dashboard layout (icon left, value + delta row, label under) with
   * an honest "—" when the comparison base is unknown (null).
   */
  delta?: number | null;
  /** Colored progress strip along the card bottom (0–100, clamped). */
  bar?: { value: number; tone: StatCardBarTone };
  className?: string;
};

const TREND_CLASS: Record<StatCardTrend, string> = {
  up: "text-success",
  down: "text-destructive",
  neutral: "text-muted-foreground",
};

const BAR_TONE_CLASS: Record<StatCardBarTone, string> = {
  success: "bg-success",
  info: "bg-info",
  warning: "bg-warning",
  destructive: "bg-destructive",
};

function DeltaBadge({ value }: { value: number | null }) {
  if (value === null) {
    return <span className="text-sm tabular-nums text-muted-foreground">—</span>;
  }
  const up = value >= 0;
  return (
    <span
      className={cn(
        "flex items-center gap-0.5 text-sm font-medium tabular-nums",
        up ? "text-success" : "text-destructive",
      )}
    >
      <span aria-hidden="true">{up ? "↑" : "↓"}</span>
      <span>{`${up ? "+" : ""}${value.toFixed(1)}%`}</span>
    </span>
  );
}

function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
      <Icon className="size-4" aria-hidden="true" />
    </span>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
  hint,
  trend = "neutral",
  delta,
  bar,
  className,
}: StatCardProps) {
  const dashboardLayout = delta !== undefined || bar !== undefined;

  // Legacy layout (label above value, icon right) stays byte-identical for
  // existing call sites; the dashboard layout only kicks in with the new props.
  if (!dashboardLayout) {
    return (
      <Card data-slot="stat-card" className={cn("gap-2", className)}>
        <CardContent className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-sm text-muted-foreground">{label}</span>
            <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
            {hint ? <span className={cn("text-xs", TREND_CLASS[trend])}>{hint}</span> : null}
          </div>
          {Icon ? <IconTile icon={Icon} /> : null}
        </CardContent>
      </Card>
    );
  }

  const barPercent = Math.min(100, Math.max(0, bar?.value ?? 0));

  return (
    <Card data-slot="stat-card" className={cn("gap-2", className)}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          {Icon ? <IconTile icon={Icon} /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
              {delta !== undefined ? <DeltaBadge value={delta} /> : null}
            </div>
            <span className="text-sm text-muted-foreground">{label}</span>
          </div>
        </div>
        {hint ? <span className={cn("text-xs", TREND_CLASS[trend])}>{hint}</span> : null}
        {bar ? (
          <div role="presentation" className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full", BAR_TONE_CLASS[bar.tone])}
              style={{ width: `${barPercent}%` }}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export type { StatCardBarTone, StatCardProps, StatCardTrend };
export { StatCard };
