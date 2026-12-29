"use client";

import { useId, useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Car, House, Repeat, ShoppingBag, TrendingDown, TrendingUp } from "lucide-react";
import { Money } from "@/components/dashboard/money";
import { getCategoryColorByIndex, getGradientEnd, type DesignLanguage } from "@/lib/design-language";
import { useElementWidth } from "@/lib/use-element-width";
import { useTweened } from "@/lib/use-tweened";
import { cn, formatWholeMoney } from "@/lib/utils";
import type { Scenario } from "@/types/budget";

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

// The palette's colours in the order of the rainbow, so any two neighbours mix
// cleanly. Leaves out its red and green, which mean behind and ahead here.
const RAMP: Record<DesignLanguage, number[]> = {
  delight: [2, 4, 0, 6, 7, 3],
  cyberpunk: [6, 1, 4, 5, 8, 3],
};

/** A tint's colour, as #rrggbb. A scenario keeps the same one everywhere. */
export function getTintColor(tint: number, designLanguage: DesignLanguage): string {
  const ramp = RAMP[designLanguage];
  const place = Math.min(1, Math.max(0, tint)) * (ramp.length - 1);
  const low = Math.min(ramp.length - 2, Math.floor(place));
  const channels = (index: number) =>
    getCategoryColorByIndex(ramp[index], designLanguage)
      .slice(1)
      .match(/../g)!
      .map((pair) => parseInt(pair, 16));
  const next = channels(low + 1);
  const mixed = channels(low).map((channel, index) =>
    Math.round(channel + (next[index] - channel) * (place - low)),
  );
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function getScenarioIcon(scenario: Scenario) {
  if (scenario.kind === "home") return House;
  if (scenario.kind !== "cash") {
    return /\b(car|truck|suv|van)\b/i.test(scenario.label) ? Car : ShoppingBag;
  }
  if (scenario.amount > 0) return TrendingUp;
  return /\b(pay|salary|job|income)\b/i.test(scenario.label) ? TrendingDown : Repeat;
}

export function ScenarioIcon({
  Icon,
  color,
  className,
}: {
  Icon: typeof Car;
  color: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", className)}
      style={{ color, backgroundColor: `color-mix(in oklab, ${color} 15%, transparent)` }}
    >
      <Icon className="size-[1.125rem]" />
    </span>
  );
}

/** The plan and the what-if as two small lines, with the gap between them shaded. */
export function Sparkline({
  values,
  baseline,
  className,
}: {
  values: number[];
  baseline: number[];
  className?: string;
}) {
  const steps = 24;
  const all = [...values, ...baseline];
  const low = Math.min(...all);
  const high = Math.max(...all, low + 1);
  const toPoints = (series: number[]) =>
    Array.from({ length: steps + 1 }, (_, step) => {
      const value = series[Math.round((step / steps) * (series.length - 1))];
      return `${(step / steps) * 100},${(37 - ((value - low) / (high - low)) * 34).toFixed(2)}`;
    });
  const last = values.length - 1;
  const color = values[last] >= baseline[last] ? "var(--positive)" : "var(--negative)";
  const line = `M${toPoints(values).join("L")}`;
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className={className} aria-hidden="true">
      <path d={`${line}L${toPoints(baseline).reverse().join("L")}Z`} fill={color} opacity={0.18} />
      <path
        d={`M${toPoints(baseline).join("L")}`}
        fill="none"
        stroke="var(--muted-foreground)"
        strokeWidth={1.25}
        strokeDasharray="1.5 4"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

export interface Lane {
  id: string;
  name: string;
  /** What happens at the end, such as "paid off Jan 2032". */
  detail: string;
  color: string;
  /** Months from today. Equal for something that happens once. */
  from: number;
  to: number;
}

/** When each scenario runs, lined up under the chart's own months. */
export function Timeline({ lanes, months }: { lanes: Lane[]; months: number }) {
  return (
    <ul aria-label="Timeline" className="mt-3">
      <AnimatePresence initial={false}>
        {lanes.map((lane) => {
          const from = Math.min(1, lane.from / months);
          const to = Math.min(1, lane.to / months);
          return (
            <motion.li
              key={lane.id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.25, ease: EASE_OUT }}
              className="overflow-hidden"
            >
              <div className="relative h-9">
                <p
                  className="absolute top-0 max-w-[65%] truncate text-xs text-muted-foreground transition-[left] duration-300 ease-out"
                  style={{ left: `${Math.min(from, 0.35) * 100}%` }}
                >
                  <span className="font-medium text-foreground">{lane.name}</span> {lane.detail}
                </p>
                <span className="absolute inset-x-0 top-[1.375rem] h-1.5 overflow-hidden rounded-full bg-muted">
                  <motion.span
                    className="absolute inset-y-0 left-0 w-full rounded-full"
                    style={{
                      originX: 0,
                      background: `linear-gradient(90deg, ${lane.color}, ${getGradientEnd(lane.color)})`,
                    }}
                    initial={{ x: `${from * 100}%`, scaleX: 0 }}
                    animate={{ x: `${from * 100}%`, scaleX: Math.max(0.012, to - from) }}
                    transition={{ type: "spring", stiffness: 170, damping: 26 }}
                  />
                </span>
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Your month
// ---------------------------------------------------------------------------

const BAR_HEIGHT = 28;
const GAP = 3;

interface MonthPart {
  id: string;
  name: string;
  color: string;
  amount: number;
}

/** A month's income as one bar, with the scenarios eating into what's left. */
export function MonthBar({
  income,
  spending,
  saving,
  leftNow,
  leftThen,
  shares,
}: {
  income: number;
  spending: number;
  saving: number;
  leftNow: number;
  leftThen: number;
  shares: MonthPart[];
}) {
  const hatchId = useId().replace(/\W/g, "");
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const earned = income + shares.reduce((sum, share) => sum + Math.max(0, share.amount), 0);
  const isOver = leftThen < 0;

  const parts = useMemo<MonthPart[]>(
    () =>
      [
        { id: "spending", name: "Spending", color: "color-mix(in oklab, var(--foreground) 72%, var(--background))", amount: spending },
        { id: "saving", name: "Saving", color: "color-mix(in oklab, var(--foreground) 38%, var(--background))", amount: saving },
        ...shares.filter((share) => share.amount < 0).map((share) => ({ ...share, amount: -share.amount })),
        { id: "left", name: "Left over", color: "var(--track)", amount: Math.max(0, leftThen) },
      ].filter((part) => part.amount > 0),
    [spending, saving, shares, leftThen],
  );
  const whole = Math.max(earned, parts.reduce((sum, part) => sum + part.amount, 0), 1);

  const target = useMemo(() => {
    const values: Record<string, number> = { earned: earned / whole };
    let start = 0;
    for (const part of parts) {
      values[`${part.id}.x`] = start;
      values[`${part.id}.w`] = part.amount / whole;
      start += part.amount / whole;
    }
    return values;
  }, [parts, earned, whole]);
  const tweened = useTweened(target, 0.0005);
  const at = (key: string) => tweened[key] ?? target[key] ?? 0;

  return (
    <section aria-label="Your month">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm text-muted-foreground">
          {isOver ? "Short each month" : "Left over each month"}
        </h2>
        <p className="text-sm tabular-nums">
          <span className="text-muted-foreground">
            {formatWholeMoney(leftNow)} <span aria-hidden="true">→</span>
            <span className="sr-only">becomes</span>{" "}
          </span>
          <Money
            whole
            value={leftThen}
            className={cn("text-xl font-semibold tracking-tight", isOver && "text-negative")}
          />
        </p>
      </div>
      <div ref={ref} className="mt-2" style={{ height: BAR_HEIGHT }}>
        {width > 0 && (
          <svg width={width} height={BAR_HEIGHT} aria-hidden="true" className="block overflow-visible">
            <defs>
              <pattern id={hatchId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="3" height="7" fill="var(--negative)" opacity="0.85" />
              </pattern>
            </defs>
            {parts.map((part, index) => {
              const partWidth = Math.max(
                2,
                at(`${part.id}.w`) * width - (index === parts.length - 1 ? 0 : GAP),
              );
              return (
                <rect
                  key={part.id}
                  x={at(`${part.id}.x`) * width}
                  width={partWidth}
                  height={BAR_HEIGHT}
                  rx={Math.min(8, partWidth / 2)}
                  style={{ fill: part.color }}
                />
              );
            })}
            {isOver && (
              <>
                <rect
                  x={at("earned") * width}
                  width={Math.max(0, (1 - at("earned")) * width)}
                  height={BAR_HEIGHT}
                  fill={`url(#${hatchId})`}
                />
                <rect x={at("earned") * width - 1} y={-5} width={2} height={BAR_HEIGHT + 10} rx={1} fill="var(--foreground)" />
              </>
            )}
          </svg>
        )}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
        {parts.map((part) => (
          <li key={part.id} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: part.color }} />
            <span className="max-w-32 truncate">{part.name}</span>
            <span className="font-medium text-foreground">{formatWholeMoney(part.amount)}</span>
          </li>
        ))}
        {isOver && (
          <li className="text-negative">Past the line is more than you bring in</li>
        )}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Opportunity cost
// ---------------------------------------------------------------------------

/** What goes out, next to what it would have grown into. */
export function OpportunityCost({
  spent,
  missed,
  annualReturn,
  years,
}: {
  spent: number;
  missed: number;
  annualReturn: number;
  years: string;
}) {
  const share = spent / (spent + missed);
  const spring = { type: "spring", stiffness: 170, damping: 26 } as const;
  return (
    <div className="py-4" data-testid="opportunity-cost">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-muted-foreground">Opportunity cost</p>
        <Money whole value={missed} className="text-lg font-semibold tracking-tight tabular-nums" />
      </div>
      <div aria-hidden="true" className="mt-2.5 space-y-1.5">
        <div className="h-2.5 overflow-hidden rounded-full">
          <motion.div
            className="h-full rounded-full bg-foreground/60"
            style={{ originX: 0 }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: share }}
            transition={spring}
          />
        </div>
        <div className="relative h-2.5 overflow-hidden rounded-full bg-positive">
          <motion.div
            className="absolute inset-0 bg-foreground/60"
            style={{ originX: 0, backgroundColor: "color-mix(in oklab, var(--foreground) 60%, var(--card))" }}
            initial={{ scaleX: 1 }}
            animate={{ scaleX: share }}
            transition={spring}
          />
        </div>
      </div>
      <p className="mt-2.5 text-xs text-muted-foreground">
        The {formatWholeMoney(spent)} you’d spend could be{" "}
        <span className="font-medium text-foreground">{formatWholeMoney(spent + missed)}</span> after{" "}
        {years} invested at {annualReturn}%, after inflation.
      </p>
    </div>
  );
}

export function Verdict({
  difference,
  isPending = false,
  className,
}: {
  difference: number;
  /** Keeps its place, but says nothing until there is an answer. */
  isPending?: boolean;
  className?: string;
}) {
  const rounded = Math.round(difference);
  return (
    <motion.span
      // Nudges when the answer flips
      key={isPending ? "pending" : Math.sign(rounded)}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: EASE_OUT }}
      className={cn(
        "font-medium",
        isPending && "invisible",
        rounded === 0 ? "text-muted-foreground" : rounded > 0 ? "text-positive" : "text-negative",
        className,
      )}
    >
      {rounded >= 0 ? "ahead" : "behind"}
    </motion.span>
  );
}
