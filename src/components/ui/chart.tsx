"use client";

import { cn } from "cn";
import type { HTMLAttributes, ReactNode } from "react";

export {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";

const CHART_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
] as const;

function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length];
}

type ChartFrameProps = HTMLAttributes<HTMLDivElement>;

function ChartFrame({ className, ...props }: ChartFrameProps) {
  return (
    <div
      data-slot="chart-frame"
      className={cn("relative h-56 w-full min-w-0", className)}
      {...props}
    />
  );
}

type ChartTooltipRow = {
  name?: unknown;
  value?: unknown;
  color?: string;
  dataKey?: unknown;
};

type ChartTooltipContentProps = {
  active?: boolean;
  payload?: ReadonlyArray<ChartTooltipRow>;
  label?: unknown;
  labelFormatter?: (label: unknown) => ReactNode;
  valueFormatter?: (value: unknown, name: unknown) => ReactNode;
};

function toDisplay(value: unknown): string {
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }
  if (typeof value === "string") {
    return value;
  }
  return "";
}

function ChartTooltipContent({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
}: ChartTooltipContentProps) {
  const rows = (payload ?? []).filter((row) => row.value !== undefined && row.value !== null);
  if (!active || rows.length === 0) {
    return null;
  }
  const heading = labelFormatter ? labelFormatter(label) : toDisplay(label);
  return (
    <div className="min-w-36 rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-md">
      {heading !== null && heading !== undefined && heading !== "" ? (
        <p className="mb-1 font-medium text-foreground">{heading}</p>
      ) : null}
      <ul className="space-y-1">
        {rows.map((row, index) => {
          const key = toDisplay(row.dataKey ?? row.name ?? index);
          return (
            <li key={key} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ background: row.color ?? chartColor(index) }}
              />
              <span className="text-muted-foreground">{toDisplay(row.name)}</span>
              <span className="ml-auto font-medium tabular-nums text-foreground">
                {valueFormatter ? valueFormatter(row.value, row.name) : toDisplay(row.value)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type ChartLegendItem = {
  label: string;
  color?: string;
};

type ChartLegendProps = {
  items: ChartLegendItem[];
  className?: string;
};

function ChartLegend({ items, className }: ChartLegendProps) {
  return (
    <ul
      data-slot="chart-legend"
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground",
        className,
      )}
    >
      {items.map((item, index) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full"
            style={{ background: item.color ?? chartColor(index) }}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export {
  CHART_COLORS,
  ChartFrame,
  ChartLegend,
  type ChartLegendItem,
  ChartTooltipContent,
  type ChartTooltipContentProps,
  type ChartTooltipRow,
  chartColor,
};
