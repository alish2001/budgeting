"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import NumberFlow from "@number-flow/react";
import { AnimatePresence, useReducedMotion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { EmptyView } from "@/components/dashboard/empty-view";
import { FutureField } from "@/components/dashboard/future-field";
import { Money } from "@/components/dashboard/money";
import { NetWorthBreakdown } from "@/components/dashboard/net-worth-breakdown";
import { Reveal } from "@/components/dashboard/reveal";
import { Segmented } from "@/components/dashboard/segmented";
import { Slider } from "@/components/ui/slider";
import { getNetWorthOutlook, getTotalOwned } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getTotalIncome, hasPlanData } from "@/lib/budget-plan";
import { getDebts, monthsToDebtFree, needsRepayment } from "@/lib/debt";
import { parseAmount } from "@/lib/money-input";
import {
  DEFAULT_ANNUAL_INFLATION,
  DEFAULT_ANNUAL_RETURN,
  MAX_ANNUAL_RATE,
  formatDuration,
  getMonthlyContribution,
  getMonthlySpending,
  monthsToReach,
  projectNetWorth,
} from "@/lib/projection";
import { useStage, type AheadRequest } from "@/lib/assistant/stage";
import { useElementWidth } from "@/lib/use-element-width";
import { useTimeline } from "@/lib/use-timeline";
import { cn, formatCompactMoney, formatMoney, formatMonth, formatWholeMoney } from "@/lib/utils";

/** The most the page’s width covers, in months. */
const HORIZON = 360;
/** The path carries on past it, to the edge of the screen. */
const DRAWN = 540;
/** Yearly returns to show around the expected one, in points. */
const RETURN_SPREAD = [-2, -1.6, -1.2, -0.8, -0.4, 0, 0.4, 0.8, 1.2, 1.6, 2];
const FIRST_LOOK = 120;
/** How much time to show, without pinching. */
const SPANS = [
  { value: "6", label: "6M", hint: "The next 6 months" },
  { value: "12", label: "1Y", hint: "The next year" },
  { value: "60", label: "5Y", hint: "The next 5 years" },
  { value: "120", label: "10Y", hint: "The next 10 years" },
  { value: String(HORIZON), label: "30Y", hint: "The next 30 years" },
];

/** How far ahead milestones are searched for. */
const SEARCH_MONTHS = 720;

/** Where today's plan leads, and what changing it would do. */
export function FutureView({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state } = useBudget();
  // Apart, because the path measures its place once, when it first appears
  if (!hasPlanData(state) && (state.settings.assets?.length ?? 0) === 0) {
    return <EmptyView text="Add some income and spending to see where it leads." />;
  }
  return <Path heroRef={heroRef} />;
}

function Path({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state, updateSettings } = useBudget();
  const { openAsset, openDebt } = useDetailDialogs();
  const [areaRef, contentWidth] = useElementWidth<HTMLDivElement>();
  const { view, month: index, goTo, show, handlers } = useTimeline(areaRef, HORIZON, FIRST_LOOK);
  // The assistant was asked about a time
  const request = useStage("ahead");
  const follow = useEffectEvent(({ months, onShown }: AheadRequest) => {
    show(Number((SPANS.find(({ value }) => Number(value) >= months) ?? SPANS[SPANS.length - 1]).value));
    goTo(Math.round(months));
    onShown();
  });
  useEffect(() => {
    if (request) follow(request);
  }, [request]);
  const [headlineRef, headline] = useElementSize<HTMLDivElement>();
  const reduceMotion = useReducedMotion();
  const [extra, setExtra] = useState(0);

  const start = getTotalOwned(state);
  const hasAssets = (state.settings.assets?.length ?? 0) > 0;
  const annualReturn = state.settings.annualReturn ?? DEFAULT_ANNUAL_RETURN;
  const annualInflation = state.settings.annualInflation ?? DEFAULT_ANNUAL_INFLATION;
  const keepsUnplanned = state.settings.keepUnplanned !== false;
  const contribution = getMonthlyContribution(state);
  const spending = getMonthlySpending(state);
  const monthly = contribution.total + extra;

  const debts = getDebts(state);
  const hasDebts = debts.length > 0;
  const showsBreakdown = hasAssets || hasDebts;
  const { netWorth, money, reachable } = useMemo(() => getNetWorthOutlook(state, SEARCH_MONTHS), [state]);
  const baseline = useMemo(() => projectNetWorth({ ...netWorth, months: DRAWN }), [netWorth]);
  const paths = useMemo(
    () =>
      RETURN_SPREAD.map((points) => {
        const outlook = getNetWorthOutlook(
          { ...state, settings: { ...state.settings, annualReturn: Math.max(0, annualReturn + points) } },
          DRAWN,
        ).netWorth;
        return projectNetWorth({ ...outlook, monthly: outlook.monthly + extra, months: DRAWN });
      }),
    [state, annualReturn, extra],
  );
  const values = paths[(paths.length - 1) / 2];

  const value = values[index];
  let putIn = start + monthly * index;
  for (let month = 1; month <= index; month += 1) putIn += netWorth.extraIn?.(month) ?? 0;
  const growth = value + (netWorth.owedAt?.(index) ?? 0) - putIn;
  const difference = value - baseline[index];

  const milestones = [
    {
      label: "3 months of expenses",
      detail: "A basic emergency fund",
      amount: spending * 3,
      from: reachable,
    },
    { label: "$100,000", detail: "In savings and investments, after debts", amount: 100_000, from: money },
    { label: "A year off", detail: "12 months of expenses", amount: spending * 12, from: reachable },
    { label: "$1 million", detail: "In today’s dollars", amount: 1_000_000, from: netWorth },
    {
      label: "Work is optional",
      detail: "25× yearly spending, a common rule of thumb",
      amount: spending * 12 * 25,
      from: money,
    },
  ]
    .filter((milestone) => milestone.amount > 0)
    .sort((a, b) => a.amount - b.amount)
    .map(({ from, ...milestone }) => ({
      ...milestone,
      months: monthsToReach(milestone.amount, { ...from, monthly: from.monthly + extra }, SEARCH_MONTHS),
    }));
  const paidInFull = debts.filter((item) => item.debt.repayment?.kind === "statement");
  // Paying a card in full every statement isn't being in debt
  if (debts.length > paidInFull.length) {
    const undecided = debts.find(needsRepayment);
    milestones.unshift({
      label: "Debt-free",
      detail: undecided
        ? `Choose how you’ll pay ${undecided.label} to see when`
        : paidInFull.length > 0
          ? "Besides cards you pay in full"
          : "Every debt in your plan paid off",
      amount: 0,
      months: monthsToDebtFree(state),
    });
  }

  const inOrder = [...milestones].sort((a, b) => (a.months ?? Infinity) - (b.months ?? Infinity));
  const ahead = milestones
    .filter((milestone) => milestone.months !== null && milestone.months > 0)
    .sort((a, b) => a.months! - b.months!);
  const next = ahead.at(0);
  const markers = ahead.map(({ label, months }) => ({ label, month: months! }));

  return (
    <>
      <div
        ref={areaRef}
        role="slider"
        tabIndex={0}
        aria-label="How far ahead"
        aria-valuemin={0}
        aria-valuemax={HORIZON}
        aria-valuenow={index}
        aria-valuetext={`${formatMonth(index)}: ${formatWholeMoney(value)}`}
        {...handlers}
        className="group relative h-[clamp(24rem,calc(100svh-20.5rem),46rem)] sm:h-[clamp(26rem,calc(100svh-16rem),46rem)] cursor-ew-resize touch-pan-y select-none outline-none beside:h-[max(24rem,calc(100svh-11rem))]"
      >
        <FutureField
          paths={paths}
          baseline={extra === 0 ? null : baseline}
          month={index}
          view={view}
          markers={markers}
          headroom={headline.height}
          headlineWidth={headline.width}
          contentWidth={contentWidth}
          className="pointer-events-none absolute inset-y-0 left-1/2 h-full w-screen -translate-x-1/2 border-positive bg-background text-foreground [mask-image:linear-gradient(transparent,black_7rem)]"
        />
        <div ref={headlineRef} className="pointer-events-none relative w-fit">
          <div ref={heroRef}>
            <h2 className="display-number text-[clamp(1.75rem,8vw,4.5rem)] font-semibold text-positive beside:text-[clamp(1.75rem,8svh,4.5rem)]">
              <When months={index} isExact={view.span <= 120} />
            </h2>
            <Money
              whole
              value={value}
              className={cn(
                "display-number block sm:-mt-4 beside:-mt-3 text-[clamp(3.25rem,16vw,9rem)] font-semibold beside:text-[clamp(3rem,14svh,9rem)]",
                value < 0 && "text-negative",
              )}
            />
          </div>
          <p className="min-h-10 text-sm tabular-nums text-muted-foreground sm:min-h-5 sm:text-base beside:max-w-[23rem] beside:text-sm">
            {index === 0 ? (
              "Drag to go through the years."
            ) : extra !== 0 ? (
              <>
                <span className="font-medium text-foreground">{formatWholeMoney(difference)} more</span> than
                without the extra {formatWholeMoney(extra)} a month
              </>
            ) : (
              <>
                {growth > 0 && <>{formatWholeMoney(growth)} of it from growth. </>}
                <span className="whitespace-nowrap">
                  Between {formatEnds(paths[0][index], paths[paths.length - 1][index])} as returns vary.
                </span>
              </>
            )}
          </p>
        </div>
        <span className="pointer-events-none absolute -inset-2 rounded-2xl ring-ring group-focus-visible:ring-2" />
      </div>

      <Segmented
        label="How much time to show"
        size="sm"
        value={view.from === 0 ? String(view.span) : ""}
        options={SPANS}
        onChange={(span) => show(Number(span))}
        className="mt-3 flex sm:ml-auto sm:w-fit"
      />

      <section
        aria-label="What if you kept more?"
        className="mt-8 grid items-center gap-x-10 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)]"
      >
        <h3 className="flex items-baseline gap-2 text-xl font-semibold tracking-tight sm:min-w-[19.5rem] sm:text-2xl">
          Keep
          <span className="tabular-nums text-positive">
            <Money whole value={extra} />
          </span>
          more a month
        </h3>
        <Slider
          value={[extra]}
          min={0}
          max={Math.max(500, Math.ceil(getTotalIncome(state) / 4 / 100) * 100)}
          step={25}
          onValueChange={([next]) => setExtra(next)}
          aria-label="Extra kept each month"
          style={{ "--slider-color": "var(--positive)" } as React.CSSProperties}
        />
      </section>

      <div className="mt-10">
        {showsBreakdown && (
          <div className="overflow-hidden rounded-2xl border border-border">
            <NetWorthBreakdown />
          </div>
        )}
        {!hasAssets && (
          <div className="divide-y divide-border text-sm">
            {!hasAssets && (
              <Assumption
                label={hasDebts ? "What you own today" : "Net worth today"}
                hint={hasDebts ? "Before taking off debts" : undefined}
                value={start}
                format={formatMoney}
                allowNegative
                onChange={(next, key) => updateSettings({ currentNetWorth: next }, key)}
              />
            )}
            {!showsBreakdown && (
              <>
                <div className="flex min-h-12 items-center justify-between gap-4">
                  <div className="text-muted-foreground">Or list what you own</div>
                  <AddLink onClick={() => openAsset()}>Add asset</AddLink>
                </div>
                <div className="flex min-h-12 items-center justify-between gap-4">
                  <div className="text-muted-foreground">Debts today</div>
                  <AddLink onClick={() => openDebt()}>Add debt</AddLink>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="mt-6 divide-y divide-border border-y border-border">
        <Fold
          title="Milestones"
          summary={next ? `Next: ${next.label}, ${formatMonth(next.months!)}` : "Where the path takes you"}
        >
          <ol className="pb-2">
            {inOrder.map((milestone) => {
              const isReached = milestone.months !== null && milestone.months <= index;
              const canVisit = milestone.months !== null && milestone.months <= HORIZON;
              return (
                <li key={milestone.label} className="border-t border-border first:border-t-0">
                  <button
                    type="button"
                    disabled={!canVisit}
                    onClick={() => {
                      goTo(milestone.months!);
                      window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
                    }}
                    className="group flex w-full items-center gap-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2 shrink-0 transition-colors duration-200",
                        isReached ? "bg-positive" : "bg-(--track)",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{milestone.label}</span>
                      <span className="block text-sm text-muted-foreground">
                        {milestone.detail}
                        {milestone.amount > 0 &&
                          !milestone.label.startsWith("$") &&
                          `, ${formatCompactMoney(milestone.amount)}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-right font-medium tabular-nums">
                      {milestone.months === null ? (
                        <span className="font-normal text-muted-foreground">Further out</span>
                      ) : milestone.months <= 0 ? (
                        <span className="text-positive">You’re there</span>
                      ) : (
                        <>
                          {formatMonth(milestone.months)}
                          <span className="block text-sm font-normal text-muted-foreground">
                            {formatDuration(milestone.months)}
                          </span>
                        </>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </Fold>
        <Fold
          title="What this assumes"
          summary={`${annualReturn}% returns, ${annualInflation}% inflation, in today’s dollars`}
        >
          <section className="max-w-xl pb-4">
            <div className="divide-y divide-border text-sm">
              <Assumption
                label="Yearly return"
                hint={hasAssets ? "On savings and investments" : undefined}
                value={annualReturn}
                format={(amount) => `${amount}%`}
                onChange={(next, key) =>
                  updateSettings({ annualReturn: Math.min(next, MAX_ANNUAL_RATE) }, key)
                }
              />
              <Assumption
                label="Yearly inflation"
                hint="Savings rise with it"
                value={annualInflation}
                format={(amount) => `${amount}%`}
                onChange={(next, key) =>
                  updateSettings({ annualInflation: Math.min(next, MAX_ANNUAL_RATE) }, key)
                }
              />
              <div className="flex min-h-12 items-center justify-between gap-4">
                <div className="text-muted-foreground">Planned savings</div>
                <div className="font-medium tabular-nums">{formatWholeMoney(contribution.saved)}/mo</div>
              </div>
              {contribution.unplanned < 0 ? (
                <div className="flex min-h-12 items-center justify-between gap-4">
                  <div className="text-muted-foreground">Overspending</div>
                  <div className="font-medium tabular-nums text-negative">
                    {formatWholeMoney(contribution.unplanned)}/mo
                  </div>
                </div>
              ) : (
                <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
                  <span className="text-muted-foreground">
                    Keep what’s left over ({formatWholeMoney(contribution.unplanned)}/mo)
                  </span>
                  <input
                    type="checkbox"
                    checked={keepsUnplanned}
                    onChange={(event) => updateSettings({ keepUnplanned: event.target.checked })}
                    className="size-5 shrink-0 accent-foreground"
                  />
                </label>
              )}
            </div>
          </section>

          <p className="pb-4 text-xs text-muted-foreground">
            A projection, not a promise. The faint paths show returns up to two points a year lower or higher.
            Assumes no tax, and that what you save each month rises with inflation.
            {state.incomeItems.some(({ pay }) => pay?.grants) &&
              " Stock from a salary counts once it vests, after tax and at today’s price. A private company’s doesn’t."}
          </p>
        </Fold>
      </div>
    </>
  );
}

/** Close together, short amounts would read the same. */
function formatEnds(low: number, high: number) {
  const format = Math.abs(high - low) < 10_000 ? formatWholeMoney : formatCompactMoney;
  return `${format(low)} and ${format(high)}`;
}

/** "In 10 years", with digits that roll as you go. Exact adds the months over. */
function When({ months, isExact }: { months: number; isExact: boolean }) {
  if (months === 0) return "Today";
  const isShort = months < 12;
  const count = isShort ? months : Math.floor(months / 12);
  const over = isExact && !isShort ? months % 12 : 0;
  return (
    <span className="inline-flex items-baseline gap-[0.22em]">
      In <NumberFlow value={count} /> {isShort ? "month" : "year"}
      {count === 1 ? "" : "s"}
      {over > 0 && (
        <span className="inline-flex items-baseline gap-[0.22em]">
          <NumberFlow value={over} /> mo
        </span>
      )}
    </span>
  );
}

/** A quiet row that opens for those who want the detail. */
function Fold({ title, summary, children }: { title: string; summary: string; children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section aria-label={title}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-14 w-full items-center justify-between gap-4 rounded-md py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-wrap gap-x-2">
          <span className="font-medium">{title}</span>
          <span className="text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown
          className={cn("size-4 shrink-0 transition-transform duration-200", isOpen && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      <AnimatePresence initial={false}>{isOpen && <Reveal>{children}</Reveal>}</AnimatePresence>
    </section>
  );
}

function AddLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-9 rounded-md font-medium underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
    >
      {children}
    </button>
  );
}

function Assumption({
  label,
  hint,
  value,
  format,
  allowNegative,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  format: (value: number) => string;
  allowNegative?: boolean;
  onChange: (value: number, coalesceKey: string) => void;
}) {
  const hintId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [focusCount, setFocusCount] = useState(0);

  const parse = (text: string): number | null => {
    const isNegative = allowNegative && /^\s*[-−]/.test(text);
    const parsed = parseAmount(text.replace(/^\s*[-−]/, "").replace(/%\s*$/, ""));
    return parsed === null ? null : isNegative ? -parsed : parsed;
  };

  return (
    <div className="flex min-h-12 items-center justify-between gap-4">
      <div className="text-muted-foreground">
        <label htmlFor={`assumption-${label}`}>{label}</label>
        {hint && (
          <p id={hintId} className="text-xs">
            {hint}
          </p>
        )}
      </div>
      <div>
        <input
          id={`assumption-${label}`}
          name={label}
          aria-describedby={hint ? hintId : undefined}
          autoComplete="off"
          value={draft ?? format(value)}
          onFocus={(event) => {
            setFocusCount((count) => count + 1);
            event.currentTarget.select();
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            const parsed = parse(event.target.value);
            if (parsed !== null) onChange(parsed, `assumption:${label}:${focusCount}`);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          className="h-9 w-32 rounded-md border border-input bg-background px-2.5 text-right text-base font-medium tabular-nums outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm"
        />
      </div>
    </div>
  );
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}
