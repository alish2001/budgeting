"use client";

import { useId, useMemo, useState } from "react";
import { getMoneyScale } from "@/lib/chart-scale";
import { useTweened } from "@/lib/use-tweened";
import { cn, formatCompactMoney } from "@/lib/utils";

const SAMPLES = 96;
const WIDTH = 1000;
const HEIGHT = 300;
const PADDING = 14;

interface ValueChartProps {
  /** One value per month, starting today. */
  values: number[];
  /** Same length, drawn dashed underneath. */
  baseline?: number[];
  baselineLabel?: string;
  /** Shade the space between the two lines instead of the area below. */
  showsGap?: boolean;
  gapColor?: string;
  label?: string;
  color: string;
  describe: (index: number) => string;
  onScrub: (index: number | null) => void;
  className?: string;
  /** Marks round amounts on the left, this many steps or so. */
  axisSteps?: number;
  /** Months to mark with an upright line. */
  monthTicks?: number[];
}

function sampleAt(values: number[], position: number): number {
  const exact = position * (values.length - 1);
  const low = Math.floor(exact);
  const high = Math.min(values.length - 1, low + 1);
  return values[low] + (values[high] - values[low]) * (exact - low);
}

/** A line you can run your finger along. Morphs between shapes. */
export function ValueChart({
  values,
  baseline,
  baselineLabel,
  showsGap = false,
  gapColor = "var(--muted-foreground)",
  label = "Projected net worth over time",
  color,
  describe,
  onScrub,
  className,
  axisSteps = 0,
  monthTicks,
}: ValueChartProps) {
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const lastIndex = values.length - 1;

  const hasAxis = axisSteps > 0;
  const { toY, ticks } = useMemo(() => {
    const all = baseline ? [...values, ...baseline] : values;
    const floor = Math.min(0, ...all);
    const { low, high, ticks } = hasAxis
      ? getMoneyScale([0, ...all], axisSteps)
      : { low: floor, high: Math.max(...all, floor + 1), ticks: [] };
    return {
      ticks,
      toY: (value: number) => PADDING + (1 - (value - low) / (high - low)) * (HEIGHT - PADDING * 2),
    };
  }, [values, baseline, hasAxis, axisSteps]);

  const target = useMemo(() => {
    const points: Record<string, number> = { zero: toY(0) };
    for (let step = 0; step <= SAMPLES; step += 1) {
      points[`v${step}`] = toY(sampleAt(values, step / SAMPLES));
      points[`b${step}`] = toY(sampleAt(baseline ?? values, step / SAMPLES));
    }
    return points;
  }, [values, baseline, toY]);

  const shape = useTweened(target, 0.15);

  const toPoints = (prefix: string) =>
    Array.from(
      { length: SAMPLES + 1 },
      (_, step) =>
        `${((step / SAMPLES) * WIDTH).toFixed(1)},${shape[`${prefix}${step}`].toFixed(2)}`,
    );
  const toPath = (prefix: string) => `M${toPoints(prefix).join("L")}`;
  const line = toPath("v");

  const scrubTo = (index: number | null) => {
    setActiveIndex(index);
    onScrub(index);
  };

  const handlePointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    scrubTo(Math.round(position * lastIndex));
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const from = activeIndex ?? lastIndex;
    const stride = event.shiftKey ? 12 : 1;
    const next = {
      ArrowLeft: from - stride,
      ArrowDown: from - stride,
      ArrowRight: from + stride,
      ArrowUp: from + stride,
      Home: 0,
      End: lastIndex,
    }[event.key];
    if (event.key === "Escape") return scrubTo(null);
    if (next === undefined) return;
    event.preventDefault();
    scrubTo(Math.min(lastIndex, Math.max(0, next)));
  };

  const shownIndex = activeIndex === null ? lastIndex : Math.min(activeIndex, lastIndex);
  const position = shownIndex / lastIndex;
  const sample = position * SAMPLES;
  const lowSample = Math.floor(sample);
  const highSample = Math.min(SAMPLES, lowSample + 1);
  const heightOf = (prefix: string) =>
    shape[`${prefix}${lowSample}`] +
    (shape[`${prefix}${highSample}`] - shape[`${prefix}${lowSample}`]) * (sample - lowSample);

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={lastIndex}
      aria-valuenow={shownIndex}
      aria-valuetext={describe(shownIndex)}
      onKeyDown={handleKeyDown}
      onBlur={() => scrubTo(null)}
      onPointerMove={handlePointer}
      onPointerDown={handlePointer}
      onPointerLeave={() => scrubTo(null)}
      onPointerUp={(event) => event.pointerType !== "mouse" && scrubTo(null)}
      className={cn(
        "relative isolate cursor-crosshair touch-pan-y select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="size-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {showsGap && baseline ? (
          // The same ribbon twice, each kept to its own side of the plan's line.
          (["above", "below"] as const).map((side) => (
            <g key={side}>
              <clipPath id={`${gradientId}-${side}`}>
                <path d={`${toPath("b")}V${side === "above" ? 0 : HEIGHT}H0Z`} />
              </clipPath>
              <linearGradient id={`${gradientId}-${side}-fill`}>
                <stop offset="0%" stopColor={gapColor} stopOpacity={0.06} />
                <stop offset="100%" stopColor={gapColor} stopOpacity={0.34} />
              </linearGradient>
              <path
                d={`${line}L${toPoints("b").reverse().join("L")}Z`}
                clipPath={`url(#${gradientId}-${side})`}
                fill={`url(#${gradientId}-${side}-fill)`}
              />
            </g>
          ))
        ) : (
          <path d={`${line}L${WIDTH},${HEIGHT}L0,${HEIGHT}Z`} fill={`url(#${gradientId})`} />
        )}
        {(hasAxis ? ticks.map(toY) : [shape.zero]).map((y) => (
          <line key={y} x1={0} x2={WIDTH} y1={y} y2={y} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
        ))}
        {baseline && (
          <path
            d={toPath("b")}
            fill="none"
            stroke="var(--muted-foreground)"
            strokeWidth={1.5}
            strokeDasharray="2 5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {ticks.map((tick) => (
        <span
          key={tick}
          aria-hidden="true"
          data-axis="money"
          className="pointer-events-none absolute right-full -translate-y-1/2 whitespace-nowrap pr-2 text-xs tabular-nums text-muted-foreground duration-300 animate-in fade-in motion-reduce:animate-none"
          style={{ top: `${(toY(tick) / HEIGHT) * 100}%` }}
        >
          {formatCompactMoney(tick).replace("-", "−")}
        </span>
      ))}
      {hasAxis && baseline && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-muted-foreground bg-background"
          style={{ left: `${position * 100}%`, top: `${(heightOf("b") / HEIGHT) * 100}%` }}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-4 ring-background"
        style={{
          left: `${position * 100}%`,
          top: `${(heightOf("v") / HEIGHT) * 100}%`,
          backgroundColor: color,
        }}
      />
      {baseline && baselineLabel && (
        <span className="pointer-events-none absolute left-0 top-2 text-xs text-muted-foreground">
          <span aria-hidden="true">┄ </span>
          {baselineLabel}
        </span>
      )}
      {monthTicks?.map((month) => (
        <div
          key={month}
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 -z-10 w-px bg-border/60"
          style={{ left: `${(month / lastIndex) * 100}%` }}
        />
      ))}
      {activeIndex !== null && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-px bg-foreground/30"
          style={{ left: `${position * 100}%` }}
        />
      )}
    </div>
  );
}
