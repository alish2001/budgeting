"use client";

import { useId, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { History, Plus } from "lucide-react";
import type { WorthPoint } from "@/backend/queries";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Money } from "@/components/dashboard/money";
import { Reveal } from "@/components/dashboard/reveal";
import { GROUPS } from "@/components/rewind/worth-chart";
import { Button } from "@/components/ui/button";
import { localToday } from "@/lib/bank-csv";
import { addDays, formatDay } from "@/lib/days";
import { HAS_BACKEND } from "@/lib/has-backend";
import type { DaySpan, MonthSummary } from "@/lib/spending";
import { setDashboardView } from "@/lib/url-state";
import { cn, formatWholeMoney } from "@/lib/utils";

type Subject = "spent" | "worth";

const EASE = [0.22, 1, 0.36, 1] as const;
const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

interface OverviewHeroProps {
  span: DaySpan;
  /** "in December", "in the last 3 months" */
  when: string;
  summary: MonthSummary;
  hasPurchases: boolean;
  now: WorthPoint;
  history: WorthPoint[] | null;
}

/** What went out and what there is. One graph follows whichever is being looked at. */
export function OverviewHero({ span, when, summary, hasPurchases, now, history }: OverviewHeroProps) {
  const [subject, setSubject] = useState<Subject>("spent");
  const [held, setHeld] = useState<string | null>(null);
  const { planned, spent, byDay } = summary;
  const today = localToday();
  const hasWorth = Object.keys(now.groups).length > 0;
  const isCurrent = span.until >= today;

  // Held at a day, the figure is what it had come to by then
  const heldIndex = held ? Math.min(byDay.length - 1, daysBetween(span.since, held) + 1) : null;
  const point = (held && history?.findLast(({ on }) => on <= held)) || (history?.at(-1) ?? now);
  const shownSpent = subject === "spent" && heldIndex !== null ? byDay[heldIndex] : spent;
  const shownWorth = subject === "worth" ? point.total : (history?.at(-1) ?? now).total;
  const left = planned - spent;
  const change = history ? shownWorth - history[0].total : null;

  const end = isCurrent ? today : span.until;
  const lines = useMemo(() => {
    const total = byDay.length - 1;
    // A purchase dated ahead of today still counts, so show it
    const last = Math.min(total, Math.max(
      daysBetween(span.since, end) + 1,
      byDay.findLastIndex((value, day) => day > 0 && value !== byDay[day - 1]),
    ));
    const spentLine: Point[] = byDay.slice(0, last + 1).map((value, at) => ({ at: at / total, value }));
    const worthLine: Point[] | null = history
      ? history.map(({ on, total: value }) => ({ at: Math.min(1, Math.max(0, (daysBetween(span.since, on) + 1) / total)), value }))
      : null;
    return { spent: spentLine, worth: worthLine };
  }, [byDay, history, span.since, end]);
  const line = lines[subject];
  const hasGraph = subject === "worth" ? line !== null : hasPurchases;

  const choose = (next: Subject) => {
    setSubject(next);
    setHeld(null);
  };

  return (
    <section aria-label="Spending and net worth" className="mt-6">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5 sm:justify-start sm:gap-x-14">
        <div role="radiogroup" aria-label="What the graph shows" className="contents">
          <Figure
            isChosen={subject === "spent"}
            onChoose={() => choose("spent")}
            label={subject === "spent" && held ? `Spent by ${formatDay(held)}` : `Spent ${when}${isCurrent ? " so far" : ""}`}
            shortLabel="Spent"
            value={shownSpent}
          >
            {planned > 0 ? (
              <>
                <span className={cn("font-medium", left < 0 ? "text-foreground" : "text-positive")}>
                  {formatWholeMoney(Math.abs(left))} {left < 0 ? "more than" : "left of"}
                </span>{" "}
                the {formatWholeMoney(planned)} you planned
              </>
            ) : (
              "Nothing planned to compare it with yet."
            )}
          </Figure>
          <Figure
            isChosen={subject === "worth"}
            onChoose={() => choose("worth")}
            label={`Net worth${subject === "worth" && held ? ` on ${formatDay(held)}` : isCurrent || !history ? " today" : ` on ${formatDay(span.until)}`}`}
            shortLabel="Net worth"
            value={hasWorth ? shownWorth : null}
          >
            {change === null ? (
              hasWorth ? "What you own, less what you owe" : "Add what you own and owe to see it"
            ) : (
              <>
                <span className={cn("font-medium", change >= 0 ? "text-positive" : "text-foreground")}>
                  {change >= 0 ? "Up" : "Down"} {formatWholeMoney(Math.abs(change))}
                </span>{" "}
                since {formatDay(history![0].on)}
              </>
            )}
          </Figure>
        </div>
        {HAS_BACKEND && (hasWorth || history) && (
          <Button variant="outline" size="sm" onClick={() => setDashboardView("rewind")} className="order-3 rounded-full pointer-coarse:h-11 pointer-coarse:px-5 sm:order-none sm:ml-auto">
            <History /> Rewind
          </Button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {hasGraph && line && (
          <Reveal key="graph">
            <LineChart
              points={line}
              span={span}
              ceiling={subject === "spent" && planned > 0 ? planned : null}
              fromZero={subject === "spent"}
              color={subject === "spent" && planned > 0 && spent > planned ? "var(--foreground)" : "var(--positive)"}
              label={
                subject === "spent"
                  ? `${formatWholeMoney(spent)} spent${planned > 0 ? `, with ${formatWholeMoney(planned)} planned` : ""}`
                  : `Net worth from ${formatWholeMoney(line[0].value)} to ${formatWholeMoney(line.at(-1)!.value)}`
              }
              held={held}
              onHold={setHeld}
            />
          </Reveal>
        )}
        {subject === "worth" && (
          <Reveal key="parts">
            <WorthParts point={point} hasWorth={hasWorth} />
          </Reveal>
        )}
      </AnimatePresence>
    </section>
  );
}

function Figure({ isChosen, onChoose, label, shortLabel, value, children }: {
  isChosen: boolean;
  onChoose: () => void;
  label: string;
  /** What it says while it's the small one. */
  shortLabel: string;
  value: number | null;
  children: React.ReactNode;
}) {
  // Long amounts get smaller, so both figures stay on one line on a phone
  const width = 0.6 * formatWholeMoney(value ?? 0).length;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isChosen}
      data-figure={shortLabel}
      onClick={onChoose}
      className={cn(
        "group rounded-lg text-left outline-none transition-opacity duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-8 focus-visible:ring-offset-background",
        !isChosen && "opacity-60 hover:opacity-100",
        // The chosen one says more, on a line of its own if it has to
        isChosen ? "order-1 max-sm:w-full" : "order-2",
        "sm:order-none",
        !isChosen && "max-sm:flex max-sm:items-baseline max-sm:gap-2",
      )}
    >
      <span className="block shrink-0 text-sm text-muted-foreground">{isChosen ? label : shortLabel}</span>
      <span
        className="display-number mt-2 block font-semibold max-sm:in-aria-[checked=false]:mt-0 transition-[font-size] duration-300 ease-out motion-reduce:transition-none"
        style={{ fontSize: isChosen ? `min(6.5rem, 15vw, ${88 / width}vw)` : "clamp(1.375rem, 4vw, 2.5rem)" }}
      >
        {value === null ? "—" : <Money whole value={value} />}
      </span>
      <span className={cn("mt-2 block text-sm tabular-nums text-muted-foreground", !isChosen && "max-md:hidden")}>{children}</span>
    </button>
  );
}

interface Point {
  /** 0–1 of the span. */
  at: number;
  value: number;
}

const WIDTH = 1000;
const HEIGHT = 200;
/** Every line has as many steps, so one can turn into another. */
const STEPS = 400;

/** A line through a span of days. Sliding along it reads off any one of them. */
function LineChart({ points, span, ceiling, fromZero, color, label, held, onHold }: {
  points: Point[];
  span: DaySpan;
  ceiling: number | null;
  fromZero: boolean;
  color: string;
  label: string;
  held: string | null;
  onHold: (day: string | null) => void;
}) {
  const gradientId = useId();
  const reduceMotion = useReducedMotion();
  const days = daysBetween(span.since, span.until) + 1;

  const { line, area, toY, valueAt, last } = useMemo(() => {
    const values = points.map(({ value }) => value);
    const high = Math.max(...values, ceiling ?? -Infinity);
    const low = fromZero ? Math.min(0, ...values) : Math.min(...values);
    // A flat line sits in the middle, rather than on the floor
    const room = high - low || Math.max(1, Math.abs(high) * 0.1);
    const top = high + room * 0.08;
    const bottom = fromZero ? low : low - room * 0.25;
    const y = (value: number) => HEIGHT - ((value - bottom) / (top - bottom || 1)) * HEIGHT;
    const read = (at: number) => points.findLast((point) => point.at <= at + 1e-9)?.value ?? points[0].value;
    const from = points[0].at;
    const to = points.at(-1)!.at;
    const path = Array.from({ length: STEPS + 1 }, (_, step) => {
      const at = from + ((to - from) * step) / STEPS;
      return `${(at * WIDTH).toFixed(1)},${y(read(at)).toFixed(1)}`;
    });
    return {
      toY: y, valueAt: read, last: to,
      line: `M${path.join("L")}`,
      area: `M${path.join("L")}L${(to * WIDTH).toFixed(1)},${HEIGHT}L${(from * WIDTH).toFixed(1)},${HEIGHT}Z`,
    };
  }, [points, ceiling, fromZero]);

  const lastIndex = Math.max(0, Math.round(last * days) - 1);
  const index = held ? Math.min(lastIndex, Math.max(0, daysBetween(span.since, held))) : null;
  const markAt = index === null ? null : (index + 1) / days;
  const hold = (next: number) => onHold(addDays(span.since, Math.min(lastIndex, Math.max(0, next))));
  const look = (event: React.PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    hold(Math.round(((event.clientX - left) / width) * days) - 1);
  };
  const morph = { duration: reduceMotion ? 0 : 0.5, ease: EASE };

  return (
    <div className="pt-8">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={lastIndex}
        aria-valuenow={index ?? lastIndex}
        aria-valuetext={`${formatDay(addDays(span.since, index ?? lastIndex))}, ${formatWholeMoney(valueAt(markAt ?? last))}`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          look(event);
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" || event.currentTarget.hasPointerCapture(event.pointerId)) look(event);
        }}
        onPointerUp={(event) => event.pointerType !== "mouse" && onHold(null)}
        onPointerCancel={() => onHold(null)}
        onPointerLeave={() => onHold(null)}
        onBlur={() => onHold(null)}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -7, PageUp: 7, Home: -Infinity, End: Infinity }[event.key];
          if (step === undefined) return;
          event.preventDefault();
          hold((index ?? lastIndex) + step);
        }}
        className="relative h-40 cursor-crosshair touch-pan-y select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-56"
      >
        <motion.svg
          aria-hidden="true"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="size-full overflow-visible"
          initial={reduceMotion ? false : { clipPath: "inset(-10px 100% -10px 0px)" }}
          animate={{ clipPath: "inset(-10px -10px -10px 0px)" }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <motion.path initial={false} animate={{ d: area }} transition={morph} fill={`url(#${gradientId})`} />
          <line x1={0} x2={WIDTH} y1={HEIGHT} y2={HEIGHT} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
          {ceiling !== null && (
            <line
              x1={0} x2={WIDTH} y1={toY(ceiling)} y2={toY(ceiling)}
              stroke="var(--muted-foreground)" strokeWidth={1.5} strokeDasharray="2 5" strokeLinecap="round" vectorEffect="non-scaling-stroke"
            />
          )}
          <motion.path
            initial={false} animate={{ d: line }} transition={morph}
            fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke"
          />
        </motion.svg>
        {ceiling !== null && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0 mt-1.5 text-xs text-muted-foreground"
            style={{ top: `${(toY(ceiling) / HEIGHT) * 100}%` }}
          >
            Planned
          </span>
        )}
        {markAt !== null && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${markAt * 100}%` }}>
            <span
              className="absolute size-3 -translate-x-[calc(50%-0.5px)] -translate-y-1/2 rounded-full border-2 border-background bg-foreground"
              style={{ top: `${(toY(valueAt(markAt)) / HEIGHT) * 100}%` }}
            />
          </span>
        )}
      </div>
      <div aria-hidden="true" className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>{formatDay(span.since)}</span>
        <span>{formatDay(span.until)}</span>
      </div>
    </div>
  );
}

/** What net worth is made of, and adding to it. */
function WorthParts({ point, hasWorth }: { point: WorthPoint; hasWorth: boolean }) {
  const { openAsset, openDebt } = useDetailDialogs();
  const parts = GROUPS.flatMap((group) => {
    const value = point.groups[group.id] ?? 0;
    return Math.round(value) === 0 ? [] : [{ ...group, value }];
  });
  const size = parts.reduce((sum, { value }) => sum + Math.abs(value), 0);

  return (
    <div className="pt-6">
      {hasWorth && (
        <>
          <div aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full">
            {parts.map(({ id, color, value }) => (
              <span
                key={id}
                className="min-w-1 transition-[flex-grow] duration-300 ease-out motion-reduce:transition-none"
                style={{ background: color, flexGrow: Math.abs(value) / size, flexBasis: 0 }}
              />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
            {parts.map(({ id, label, color, value }) => (
              <li key={id} className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2 rounded-full" style={{ background: color }} />
                {label} <span className="tabular-nums text-foreground">{formatWholeMoney(Math.abs(value))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11 pointer-coarse:px-5" onClick={() => openAsset()}>
          <Plus /> Something you own
        </Button>
        <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11 pointer-coarse:px-5" onClick={() => openDebt()}>
          <Plus /> A debt
        </Button>
      </div>
    </div>
  );
}
