"use client";

import { useMemo, useState } from "react";
import { getMoneyScale } from "@/lib/chart-scale";
import { addMonths, monthName } from "@/lib/lab";
import type { Path, Way } from "@/lib/play/ask";
import { SAMPLE_TODAY } from "@/lib/play/ledger";
import { useWindowHeight } from "@/components/play/use-window-height";
import { useElementWidth } from "@/lib/use-element-width";
import { useTweened } from "@/lib/use-tweened";
import { formatCompactMoney, formatWholeMoney } from "@/lib/utils";

const TOP = 16;
const BOTTOM = 28;
const LEFT = 44;
const RIGHT = 12;
/** More payments than this and the dots run into a line. */
const MOST_DOTS = 36;
/** Points along each line, however many months it covers, so it can change length smoothly. */
const SAMPLES = 120;

const valueAt = (values: number[], position: number) => {
  const low = Math.min(values.length - 1, Math.floor(position));
  const high = Math.min(values.length - 1, low + 1);
  return values[low] + (values[high] - values[low]) * (position - low);
};

/** The money to hand on each way of paying, all at once. The chosen one is lit. */
export function MoneyPaths({
  paths,
  chosen,
  color,
  onChoose,
}: {
  paths: Path[];
  chosen: Way;
  color: string;
  onChoose: (way: Way) => void;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const windowHeight = useWindowHeight();
  const height = Math.round(Math.min(380, Math.max(200, Math.min(width * 0.42, windowHeight - 350))));
  const months = paths[0].money.length - 1;

  const { low, high, ticks } = useMemo(
    () => getMoneyScale([0, ...paths.flatMap(({ money }) => money)], 4),
    [paths],
  );
  // Values glide, and the scale with them
  const target = useMemo(() => {
    const values: Record<string, number> = { low, high, months };
    for (const { way, money } of paths) {
      for (let step = 0; step <= SAMPLES; step += 1) values[`${way}${step}`] = valueAt(money, (step / SAMPLES) * months);
    }
    return values;
  }, [paths, low, high, months]);
  const shape = useTweened(target, 0.5, 9);

  const inner = Math.max(1, width - LEFT - RIGHT);
  const toX = (month: number) => LEFT + (month / months) * inner;
  const toY = (value: number) =>
    TOP + (1 - (value - shape.low) / Math.max(1, shape.high - shape.low)) * (height - TOP - BOTTOM);
  const lineOf = (way: Way) =>
    Array.from({ length: SAMPLES + 1 }, (_, step) =>
      `${(LEFT + (step / SAMPLES) * inner).toFixed(1)},${toY(shape[`${way}${step}`] ?? 0).toFixed(1)}`,
    ).join("L");
  const heightAt = (way: Way, month: number) => {
    const position = (month / months) * SAMPLES;
    const step = Math.min(SAMPLES, Math.floor(position));
    const next = Math.min(SAMPLES, step + 1);
    const from = shape[`${way}${step}`] ?? 0;
    return toY(from + ((shape[`${way}${next}`] ?? 0) - from) * (position - step));
  };

  const lit = paths.find(({ way }) => way === chosen)!;
  const gaps = width < 520 ? 2 : 4;
  const labelled = Array.from({ length: gaps + 1 }, (_, part) => Math.round((months * part) / gaps));
  const shown = pointed ?? months;

  const point = (event: React.PointerEvent) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const month = Math.round(((event.clientX - bounds.left - LEFT) / inner) * months);
    setPointed(Math.min(months, Math.max(0, month)));
  };

  return (
    <div ref={ref} className="relative">
      <div className="flex min-h-6 items-baseline justify-between text-sm">
        <span className="text-muted-foreground">Money to hand</span>
        <span>
          <span className="text-muted-foreground">{shown === 0 ? "Today" : monthName(addMonths(SAMPLE_TODAY.month, shown))} </span>
          <span className="font-semibold tabular-nums">{formatWholeMoney(lit.money[Math.min(shown, months)])}</span>
        </span>
      </div>
      <svg
        width="100%"
        height={height}
        role="img"
        aria-label={`Money to hand over ${months} months. ${lit.title}: ${formatWholeMoney(lit.money[months])} at the end.`}
        className="touch-pan-y select-none"
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setPointed(null)}
      >
        {width > 0 && (
          <>
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={LEFT} x2={width - RIGHT} y1={toY(tick)} y2={toY(tick)} stroke="var(--border)" />
                <text x={LEFT - 8} y={toY(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {formatCompactMoney(tick).replace("-", "−")}
                </text>
              </g>
            ))}
            {labelled.map((month, index) => (
              <text
                key={month}
                x={toX(month)}
                y={height - 6}
                textAnchor={index === 0 ? "start" : index === gaps ? "end" : "middle"}
                className="fill-muted-foreground text-[11px]"
              >
                {month === 0 ? "Today" : monthName(addMonths(SAMPLE_TODAY.month, month), "short")}
              </text>
            ))}
            {pointed !== null && (
              <line x1={toX(pointed)} x2={toX(pointed)} y1={TOP} y2={height - BOTTOM} stroke="var(--foreground)" opacity={0.25} />
            )}
            {[...paths].sort((a, b) => Number(a.way === chosen) - Number(b.way === chosen)).map(({ way }) => {
              const isLit = way === chosen;
              return (
                <g key={way}>
                  {isLit && <path d={`M${lineOf(way)}`} fill="none" stroke={color} strokeWidth={18} strokeLinejoin="round" opacity={0.12} />}
                  <path
                    d={`M${lineOf(way)}`}
                    fill="none"
                    stroke={isLit ? color : "var(--muted-foreground)"}
                    strokeWidth={isLit ? 3 : 1.5}
                    strokeLinejoin="round"
                    opacity={isLit ? 1 : 0.4}
                    className="transition-[stroke,opacity] duration-300"
                  />
                  {/* A wide, unseen line to tap */}
                  {!isLit && <path d={`M${lineOf(way)}`} fill="none" stroke="transparent" strokeWidth={26} className="cursor-pointer" onClick={() => onChoose(way)} />}
                </g>
              );
            })}
            {lit.payments.length <= MOST_DOTS &&
              lit.payments.map((month) => (
                <circle
                  key={`${lit.way}-${month}`}
                  cx={toX(month)}
                  cy={heightAt(lit.way, month)}
                  r={lit.payments.length === 1 ? 10 : 4}
                  fill={color}
                  stroke="var(--background)"
                  strokeWidth={2}
                  className="animate-in fade-in zoom-in-50 duration-300 [transform-box:fill-box] [transform-origin:center] motion-reduce:animate-none"
                />
              ))}
          </>
        )}
      </svg>
    </div>
  );
}
