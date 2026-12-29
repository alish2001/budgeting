"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useReducedMotion } from "framer-motion";
import { Money } from "@/components/dashboard/money";
import { css, hash, toRgb, toRgbFromCss, mix, type Rgb } from "@/components/dashboard/simulation-field";
import { getNetWorthOutlook } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { isSavingsCategory } from "@/lib/budget-plan";
import { projectNetWorth } from "@/lib/projection";
import { cn, formatCompactMoney, formatWholeMoney } from "@/lib/utils";
import type { BudgetPlan } from "@/types/budget";

const DAYS_A_MONTH = 365.25 / 12;
const STOPS = [
  { days: 1, name: "a day", short: "Day" },
  { days: 7, name: "a week", short: "Week" },
  { days: DAYS_A_MONTH, name: "a month", short: "Month" },
  { days: DAYS_A_MONTH * 3, name: "a season", short: "Season" },
  { days: 365.25, name: "a year", short: "Year" },
  { days: 365.25 * 3, name: "three years", short: "3 years" },
  { days: 365.25 * 10, name: "a decade", short: "Decade" },
  { days: 365.25 * 30, name: "thirty years", short: "30 years" },
];
const LAST = STOPS.length - 1;
const COLORS: Rgb[] = ["#f0607a", "#e8653a", "#c98516", "#6f9e2e", "#0ea5a0", "#4a86e8", "#6e5ff0", "#c158c9"].map(toRgb);
/** Between two stops on the dial, in pixels. */
const SPACING = 132;
const MONTHS = 360;

/** Days covered at a place on the dial, where every stop is one step apart. */
function daysAt(turn: number): number {
  const low = Math.min(LAST - 1, Math.max(0, Math.floor(turn)));
  const [from, to] = [STOPS[low].days, STOPS[low + 1].days];
  return from * (to / from) ** (turn - low);
}

function colorAt(turn: number): Rgb {
  const low = Math.min(LAST - 1, Math.max(0, Math.floor(turn)));
  return mix(COLORS[low], COLORS[low + 1], turn - low);
}

/** What ends up staying yours over a stretch of time, growth included. */
function useKept(plan: BudgetPlan) {
  return useMemo(() => {
    const { netWorth } = getNetWorthOutlook(plan, MONTHS + 1);
    const values = projectNetWorth({ ...netWorth, months: MONTHS + 1 });
    return (days: number) => {
      const at = Math.min(MONTHS, days / DAYS_A_MONTH);
      const low = Math.floor(at);
      return values[low] + (values[low + 1] - values[low]) * (at - low) - values[0];
    };
  }, [plan]);
}

/** The amount in terms of the person's own life: "2 months of rent". */
function getMeaning(plan: BudgetPlan, amount: number): string | null {
  const items = plan.budgetItems
    .filter((item) => item.amount >= 40 && !item.debt && !item.fromPay && !isSavingsCategory(plan, item.categoryId))
    .sort((a, b) => a.amount - b.amount);
  for (const item of items) {
    const months = amount / item.amount;
    const name = item.label.toLowerCase();
    if (months < 0.2) return `About ${Math.max(1, Math.round(months * DAYS_A_MONTH))} days of ${name}.`;
    if (months < 1) return `About ${Math.max(1, Math.round(months * 4.35))} week${Math.round(months * 4.35) > 1 ? "s" : ""} of ${name}.`;
    if (months < 11.5) return `About ${Math.round(months) || 1} month${Math.round(months) > 1 ? "s" : ""} of ${name}.`;
  }
  const spending = items.reduce((sum, item) => sum + item.amount, 0) * 12;
  if (spending <= 0) return null;
  const years = amount / spending;
  if (years < 1) return `About ${Math.round(years * 12)} months of everything you spend.`;
  return `About ${Math.round(years)} year${Math.round(years) > 1 ? "s" : ""} of everything you spend.`;
}

export function DialLook() {
  const { state } = useBudget();
  const kept = useKept(state);
  const [turn, setTurn] = useState(2);
  const turnRef = useRef(2);
  const nearest = Math.round(turn);
  const isOnStop = Math.abs(turn - nearest) < 0.06;
  const days = daysAt(turn);
  const amount = kept(days);
  const color = css(colorAt(turn));

  const move = useCallback((next: number) => {
    turnRef.current = Math.min(LAST, Math.max(0, next));
    setTurn(turnRef.current);
  }, []);

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <Squares turnRef={turnRef} kept={kept} />
      <header className="relative flex h-14 shrink-0 items-center justify-between px-4 sm:px-10">
        <Link href="/" className="delight-serif-display rounded-md text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Oversight
        </Link>
      </header>
      <div className="pointer-events-none relative flex-1 px-4 pt-[2svh] sm:px-10 sm:pt-[6svh] squat:pt-0">
        <h1 className="display-number text-[clamp(1.75rem,min(7.5vw,8svh),4.25rem)] font-semibold">
          In{" "}
          <span style={{ color }}>
            {isOnStop ? STOPS[nearest].name : describe(days)}
          </span>
          <br />
          <span className="mt-[0.15em] inline-block">you keep</span>
        </h1>
        <Money
          whole
          value={amount}
          className="display-number block text-[clamp(3.5rem,min(18vw,20svh),11rem)] font-semibold [--number-flow-mask-height:0.1em]"
        />
        <p className="mt-2 max-w-[17rem] text-sm text-muted-foreground sm:mt-4 sm:max-w-sm sm:text-lg">
          {getMeaning(state, amount)}
          <span className="mt-1 block text-xs opacity-80 sm:text-sm">Savings, what’s left over, debt paid down and growth.</span>
        </p>
      </div>
      <Dial turn={turn} turnRef={turnRef} onTurn={move} color={color} />
    </main>
  );
}

function describe(days: number): string {
  if (days < 13.5) return `${Math.round(days)} days`;
  if (days < 45) return `${Math.round(days / 7)} weeks`;
  if (days < 700) return `${Math.round(days / DAYS_A_MONTH)} months`;
  return `${Math.round(days / 365.25)} years`;
}

/** A wheel seen from the edge: drag, flick, scroll or use the arrow keys. It comes to rest on a stop. */
function Dial({ turn, turnRef, onTurn, color }: {
  turn: number;
  turnRef: React.RefObject<number>;
  onTurn: (turn: number) => void;
  color: string;
}) {
  const reduceMotion = useReducedMotion();
  const frame = useRef(0);
  /** Where it's heading, so quick key presses add up. */
  const goalRef = useRef(Math.round(turn));
  const drag = useRef<{ x: number; turn: number; speed: number; at: number; moved: boolean } | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);

  const glideTo = useCallback((target: number) => {
    cancelAnimationFrame(frame.current);
    const goal = Math.min(LAST, Math.max(0, target));
    goalRef.current = goal;
    if (reduceMotion) return onTurn(goal);
    let last = performance.now();
    const tick = (time: number) => {
      const distance = goal - turnRef.current;
      if (Math.abs(distance) < 0.002) return onTurn(goal);
      onTurn(turnRef.current + distance * (1 - Math.exp((-9 * Math.min(50, time - last)) / 1000)));
      last = time;
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [onTurn, reduceMotion, turnRef]);

  useEffect(() => {
    let settle = 0;
    // React's own wheel listener is passive, so it couldn't stop the page from bouncing
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      cancelAnimationFrame(frame.current);
      onTurn(turnRef.current + (event.deltaY + event.deltaX) / 420);
      window.clearTimeout(settle);
      settle = window.setTimeout(() => glideTo(Math.round(turnRef.current)), 160);
    };
    window.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", handleWheel);
      window.clearTimeout(settle);
      cancelAnimationFrame(frame.current);
    };
  }, [glideTo, onTurn, turnRef]);

  const ticks = Array.from({ length: LAST * 10 + 1 }, (_, index) => index / 10);
  return (
    <div
      ref={areaRef}
      role="slider"
      tabIndex={0}
      aria-label="How much time"
      aria-valuemin={0}
      aria-valuemax={LAST}
      aria-valuenow={Math.round(turn * 10) / 10}
      aria-valuetext={STOPS[Math.round(turn)].name}
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
        if (event.key === "Home") glideTo(0);
        else if (event.key === "End") glideTo(LAST);
        else if (step) glideTo(Math.round(goalRef.current) + step);
        else return;
        event.preventDefault();
      }}
      onPointerDown={(event) => {
        cancelAnimationFrame(frame.current);
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, turn: turnRef.current, speed: 0, at: event.timeStamp, moved: false };
      }}
      onPointerMove={(event) => {
        const held = drag.current;
        if (!held) return;
        const next = held.turn - (event.clientX - held.x) / SPACING;
        const passed = Math.max(1, event.timeStamp - held.at);
        held.speed = held.speed * 0.6 + ((next - turnRef.current) / passed) * 0.4;
        held.at = event.timeStamp;
        held.moved ||= Math.abs(event.clientX - held.x) > 4;
        onTurn(next);
      }}
      onPointerUp={(event) => {
        const held = drag.current;
        drag.current = null;
        if (!held) return;
        const { left, width } = event.currentTarget.getBoundingClientRect();
        // A tap goes to what was tapped, a flick carries on
        glideTo(Math.round(held.moved ? turnRef.current + held.speed * 220 : turnRef.current + (event.clientX - left - width / 2) / SPACING));
      }}
      onPointerCancel={() => {
        drag.current = null;
        glideTo(Math.round(turnRef.current));
      }}
      className="group relative h-28 shrink-0 cursor-grab touch-none select-none overflow-hidden outline-none active:cursor-grabbing [mask-image:linear-gradient(90deg,transparent,black_18%,black_82%,transparent)] squat:h-20"
    >
      <div className="absolute inset-y-0 left-1/2" style={{ transform: `translateX(${-turn * SPACING}px)` }}>
        {ticks.map((at) => {
          const isStop = Number.isInteger(at);
          const near = Math.max(0, 1 - Math.abs(at - turn) * 1.6);
          return (
            <span
              key={at}
              className="absolute top-3 w-px origin-top bg-foreground"
              style={{ left: at * SPACING, height: 22, opacity: isStop ? 0.9 : 0.28 + near * 0.3, transform: `scaleY(${(isStop ? 1 : 0.42) + near * 0.35})` }}
            />
          );
        })}
        {STOPS.map((stop, index) => (
          <span
            key={stop.short}
            className={cn("absolute top-12 -translate-x-1/2 whitespace-nowrap text-sm font-medium transition-opacity duration-200", Math.round(turn) !== index && "opacity-45")}
            style={{ left: index * SPACING }}
          >
            {stop.short}
          </span>
        ))}
      </div>
      <span className="absolute left-1/2 top-0 h-10 w-[3px] -translate-x-1/2" style={{ background: color }} />
      <span className="absolute inset-x-[20%] bottom-3 top-1 rounded-xl ring-ring group-focus-visible:ring-2" />
    </div>
  );
}

/** Every stretch of time as a square, to scale, each holding all the shorter ones. */
function Squares({ turnRef, kept }: { turnRef: React.RefObject<number>; kept: (days: number) => number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let width = 0;
    let height = 0;
    let frame = 0;

    const draw = (time: number) => {
      const style = getComputedStyle(canvas);
      const ink = toRgbFromCss(style.color);
      const isDark = ink[0] > 128;
      const turn = turnRef.current;
      const isNarrow = width < 700;
      const edge = isNarrow ? 16 : 40;
      const right = width - edge;
      const bottom = height - 128;
      const full = isNarrow ? Math.min(width - edge * 2, height * 0.43) : Math.min(width * 0.52, height * 0.74);
      const now = Math.max(1, kept(daysAt(turn)));
      const sideOf = (amount: number) => full * Math.sqrt(Math.max(0, amount) / now);
      context.clearRect(0, 0, width, height);

      // What's kept by now, filled in with little squares that hold together as data does
      const rgb = colorAt(turn);
      const glow = context.createLinearGradient(right, bottom, right - full, bottom - full);
      glow.addColorStop(0, css(rgb, isDark ? 0.5 : 0.4));
      glow.addColorStop(1, css(rgb, isDark ? 0.1 : 0.08));
      context.fillStyle = glow;
      context.fillRect(right - full, bottom - full, full, full);
      const cell = 12;
      const across = Math.ceil(full / cell);
      for (let column = 0; column < across; column += 1) {
        for (let row = 0; row < across; row += 1) {
          const far = Math.max(column, row) / across;
          const beat = reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time / 900 + hash(column, row) * 40);
          if (hash(row + 91, column) < far * 0.93) continue;
          context.fillStyle = css(rgb, (0.12 + 0.5 * (1 - far)) * (0.55 + 0.45 * beat));
          context.fillRect(right - (column + 1) * cell + 2, bottom - (row + 1) * cell + 2, 4, 4);
        }
      }
      context.strokeStyle = css(rgb);
      context.lineWidth = 2;
      context.strokeRect(right - full, bottom - full, full, full);

      context.font = `500 13px ${style.fontFamily}`;
      context.textBaseline = "top";
      STOPS.forEach((stop, index) => {
        const amount = kept(stop.days);
        const side = sideOf(amount);
        const passed = turn - index;
        if (side < 3 || passed < -0.85 || Math.abs(passed) < 0.02) return;
        // The next one only shows on the way to it, or it would cross the words
        const alpha = passed < 0 ? 0.6 * Math.max(0, passed + 0.85) : Math.min(0.95, passed * 2);
        context.strokeStyle = css(passed > 0 ? COLORS[index] : ink, alpha);
        context.lineWidth = 1;
        if (passed > 0) {
          context.fillStyle = css(COLORS[index], 0.2 * alpha);
          context.fillRect(right - side, bottom - side, side, side);
        }
        context.strokeRect(Math.round(right - side) + 0.5, Math.round(bottom - side) + 0.5, side, side);
        if (passed > 0 && side > 74) {
          context.fillStyle = css(ink, alpha);
          context.fillText(stop.short, right - side + 9, bottom - side + 9);
          context.fillStyle = css(ink, alpha * 0.65);
          context.fillText(amount >= 10_000 ? formatCompactMoney(amount) : formatWholeMoney(amount), right - side + 9, bottom - side + 26);
        }
      });
    };

    const tick = (time: number) => {
      draw(reduceMotion ? 0 : time);
      frame = requestAnimationFrame(tick);
    };
    const resizing = new ResizeObserver(([{ contentRect }]) => {
      width = contentRect.width;
      height = contentRect.height;
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      context.setTransform(density, 0, 0, density, 0, 0);
    });
    resizing.observe(canvas);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
    };
  }, [kept, reduceMotion, turnRef]);

  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />;
}
