"use client";

import { useMemo, useState } from "react";
import { Segmented } from "@/components/dashboard/segmented";
import { ValueChart } from "@/components/dashboard/value-chart";
import { getMonthTicks } from "@/lib/chart-scale";
import { addMonths, monthName } from "@/lib/lab";
import { cn, formatWholeMoney } from "@/lib/utils";

/** "−$3,818", "+$500" or "$0". */
function formatChange(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded === 0) return "$0";
  return `${rounded < 0 ? "−" : "+"}${formatWholeMoney(Math.abs(rounded))}`;
}

/**
 * Net worth with and without the scenarios. Next to a whole net worth most
 * purchases are a hair's breadth. That's worth seeing, and so is what sets the
 * two apart: zoomed in, "without" becomes the zero line to measure from.
 */
export function LabChart({
  values,
  baseline,
  thisMonth,
  color,
  without,
  className,
  chartClassName,
  isBrief = false,
}: {
  values: number[];
  baseline: number[];
  thisMonth: string;
  /** The scenario's own, or the text's when there are several. */
  color: string;
  /** "it" or "these". */
  without: string;
  className?: string;
  /** Its height. */
  chartClassName: string;
  /** Among other things on one screen: fewer amounts, and only zooms in where there is height for it. */
  isBrief?: boolean;
}) {
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [view, setView] = useState<"all" | "difference">("all");
  const isZoomed = view === "difference";
  const months = values.length - 1;
  const index = Math.min(scrubbed ?? months, months);
  const differences = useMemo(() => values.map((value, month) => value - baseline[month]), [values, baseline]);
  const zero = useMemo(() => baseline.map(() => 0), [baseline]);
  const on = (month: number) => monthName(addMonths(thisMonth, month));

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm tabular-nums text-muted-foreground">Net worth in {on(index)}</p>
        <Segmented
          label="Chart"
          size="sm"
          className={cn(isBrief && "[@media(max-height:50rem)]:hidden")}
          value={view}
          onChange={setView}
          options={[
            { value: "all", label: "Full picture" },
            { value: "difference", label: "Difference" },
          ]}
        />
      </div>
      <dl className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 tabular-nums sm:gap-x-8 beside:gap-x-4">
        <Reading label={`With ${without}`} value={formatWholeMoney(values[index]).replace("-", "−")}>
          <span className="w-4 border-t-[2.5px]" style={{ borderColor: color }} />
        </Reading>
        <Reading label={`Without ${without}`} value={formatWholeMoney(baseline[index]).replace("-", "−")}>
          <span className="w-4 border-t-2 border-dashed border-muted-foreground" />
        </Reading>
        <Reading label="Difference" value={formatChange(differences[index])}>
          <span className="size-2.5 rounded-[3px]" style={{ background: `color-mix(in oklab, ${color} 55%, transparent)` }} />
        </Reading>
      </dl>
      <div className="pl-12">
        <ValueChart
          className={cn("mt-3 snug:mt-2 squat:mt-2", chartClassName)}
          label={`Net worth with and without ${without}`}
          values={isZoomed ? differences : values}
          baseline={isZoomed ? zero : baseline}
          axisSteps={isBrief ? 2 : 4}
          monthTicks={getMonthTicks(months)}
          showsGap
          gapColor={color}
          color={color}
          onScrub={setScrubbed}
          describe={(month) =>
            `${on(month)}: ${formatWholeMoney(values[month])}, or ${formatWholeMoney(baseline[month])} without ${without}. ${formatChange(differences[month])} difference`
          }
        />
      </div>
    </div>
  );
}

function Reading({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden="true" className="flex">{children}</span>
        {label}
      </dt>
      <dd className="text-base font-semibold sm:text-lg squat:text-sm">{value}</dd>
    </div>
  );
}

/** Dates under the chart's upright lines. */
export function MonthAxis({ months, thisMonth, start }: { months: number; thisMonth: string; start: string }) {
  return (
    <div data-axis="months" className="@container relative mt-1.5 h-4 text-xs tabular-nums text-muted-foreground">
      {getMonthTicks(months).map((month, index, all) => (
        <span
          key={month}
          className={cn(
            "absolute whitespace-nowrap",
            // Every other one where it's narrow, counted from the end so that stays
            index > 0 && (index === 1 || (all.length - 1 - index) % 2 === 1) && index < all.length - 1 && "@max-md:hidden",
            index > 0 && (index === all.length - 1 ? "-translate-x-full" : "-translate-x-1/2"),
          )}
          style={{ left: `${(month / months) * 100}%` }}
        >
          {month === 0 ? start : monthName(addMonths(thisMonth, month), "short").replace(/ \d\d(\d\d)$/, " ’$1")}
        </span>
      ))}
    </div>
  );
}
