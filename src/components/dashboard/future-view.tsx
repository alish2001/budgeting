"use client";

import { useId, useMemo, useState } from "react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { EmptyView } from "@/components/dashboard/flow-view";
import { Money } from "@/components/dashboard/money";
import { NetWorthBreakdown } from "@/components/dashboard/net-worth-breakdown";
import { Segmented } from "@/components/dashboard/segmented";
import { ValueChart } from "@/components/dashboard/value-chart";
import { Slider } from "@/components/ui/slider";
import { getNetWorthOutlook, getTotalOwned } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getTotalIncome, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import { getDebts, getTotalOwed, monthsToDebtFree, needsRepayment } from "@/lib/debt";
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
import { cn, formatCompactMoney, formatMoney, formatMonth, formatWholeMoney } from "@/lib/utils";

const HORIZONS = ["1", "3", "5", "10", "20", "30"] as const;
type Horizon = (typeof HORIZONS)[number];

/** How far ahead milestones are searched for. */
const SEARCH_MONTHS = 720;

/** Where today's plan leads, and what changing it would do. */
export function FutureView({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state, updateSettings } = useBudget();
  const { openAsset, openDebt } = useDetailDialogs();
  const [horizon, setHorizon] = useState<Horizon>("10");
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [extra, setExtra] = useState(0);

  const start = getTotalOwned(state);
  const hasAssets = (state.settings.assets?.length ?? 0) > 0;
  const annualReturn = state.settings.annualReturn ?? DEFAULT_ANNUAL_RETURN;
  const annualInflation = state.settings.annualInflation ?? DEFAULT_ANNUAL_INFLATION;
  const keepsUnplanned = state.settings.keepUnplanned !== false;
  const contribution = getMonthlyContribution(state);
  const spending = getMonthlySpending(state);
  const months = Number(horizon) * 12;
  const monthly = contribution.total + extra;

  const debts = getDebts(state);
  const hasDebts = debts.length > 0;
  const { netWorth, money, reachable } = useMemo(
    () => getNetWorthOutlook(state, SEARCH_MONTHS),
    [state],
  );
  const baseline = useMemo(() => projectNetWorth({ ...netWorth, months }), [netWorth, months]);
  const values = useMemo(
    () => projectNetWorth({ ...netWorth, monthly: netWorth.monthly + extra, months }),
    [netWorth, extra, months],
  );

  const index = Math.min(scrubbed ?? months, months);
  const value = values[index];
  let putIn = start + monthly * index;
  for (let month = 1; month <= index; month += 1) putIn += netWorth.extraIn?.(month) ?? 0;
  const growth = value + (netWorth.owedAt?.(index) ?? 0) - putIn;
  const difference = value - baseline[index];
  const isGrowing = values[months] >= values[0];

  const milestones = [
    { label: "3 months of expenses", detail: "A basic emergency fund", amount: spending * 3, from: reachable },
    { label: "$100,000", detail: "Returns start to pull their weight", amount: 100_000, from: money },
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
      months: monthsToReach(
        milestone.amount,
        { ...from, monthly: from.monthly + extra },
        SEARCH_MONTHS,
      ),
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


  const habits = state.budgetItems
    .filter((item) => item.amount > 0 && !item.debt && !item.fromPay && !isSavingsCategory(state, item.categoryId))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8)
    .map((item) => ({
      ...item,
      total: projectNetWorth({ start: 0, monthly: item.amount, annualReturn, annualInflation, months })[months],
    }));

  if (!hasPlanData(state) && !hasAssets) {
    return <EmptyView text="Add some income and spending to see where it leads." />;
  }

  return (
    <>
      <div ref={heroRef}>
        <p className="text-sm text-muted-foreground">
          {index === 0 ? "Today you have" : `${formatMonth(index)}, in today’s dollars`}
        </p>
        <Money
          whole
          value={value}
          className={cn(
            "display-number mt-3 block text-[clamp(3rem,13vw,6.5rem)] font-semibold",
            value < 0 && "text-negative",
          )}
        />
        <p className="mt-3 min-h-5 text-sm tabular-nums">
          {extra !== 0 && index > 0 ? (
            <span className="font-medium text-positive">
              {formatWholeMoney(difference)} more than your current plan
            </span>
          ) : growth > 0 ? (
            <span className="font-medium text-positive">
              {formatWholeMoney(growth)} of that is growth after inflation
            </span>
          ) : null}
        </p>
      </div>

      <ValueChart
        className="mt-6 h-56 sm:h-80"
        values={values}
        baseline={extra !== 0 ? baseline : undefined}
        baselineLabel="Current plan"
        color={isGrowing ? "var(--positive)" : "var(--negative)"}
        onScrub={setScrubbed}
        describe={(month) => `${formatMonth(month)}: ${formatWholeMoney(values[month])}`}
      />
      <div className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>Today</span>
        <span>{formatMonth(months)}</span>
      </div>
      <div className="mt-4">
        <Segmented
          label="How far ahead"
          value={horizon}
          onChange={setHorizon}
          className="w-full sm:w-auto [&>button]:px-2 sm:[&>button]:px-4"
          options={HORIZONS.map((years) => ({ value: years, label: `${years}Y` }))}
        />
      </div>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-px overflow-hidden rounded-2xl border border-border bg-border lg:grid-cols-[repeat(2,minmax(0,1fr))]">
        {hasAssets && <NetWorthBreakdown />}
        <section className="bg-card p-4 sm:p-6">
          <h2 className="text-base font-semibold">What if you kept more?</h2>
          <div className="mt-4 flex items-baseline justify-between gap-3">
            <span className="text-sm text-muted-foreground">Extra each month</span>
            <Money whole value={extra} className="text-xl font-semibold tabular-nums" />
          </div>
          <Slider
            value={[extra]}
            min={0}
            max={Math.max(500, Math.ceil(getTotalIncome(state) / 4 / 100) * 100)}
            step={25}
            onValueChange={([next]) => setExtra(next)}
            aria-label="Extra saved each month"
            style={{ "--slider-color": "var(--positive)" } as React.CSSProperties}
          />
          <p className="text-sm text-muted-foreground">
            {extra > 0 ? (
              <>
                Worth{" "}
                <span className="font-medium text-foreground">
                  {formatWholeMoney(values[months] - baseline[months])}
                </span>{" "}
                in {horizon} {horizon === "1" ? "year" : "years"}.
              </>
            ) : (
              "Drag to compare it with your current plan."
            )}
          </p>
        </section>

        <section className="bg-card p-4 sm:p-6">
          <h2 className="text-base font-semibold">Assumptions</h2>
          <div className="mt-3 divide-y divide-border text-sm">
            {!hasAssets && (
              <>
                <Assumption
                  label={hasDebts ? "What you own today" : "Net worth today"}
                  hint={hasDebts ? "Before taking off debts" : undefined}
                  value={start}
                  format={formatMoney}
                  allowNegative
                  onChange={(next, key) => updateSettings({ currentNetWorth: next }, key)}
                />
                <div className="flex min-h-12 items-center justify-between gap-4">
                  <div className="text-muted-foreground">Or list what you own</div>
                  <button
                    type="button"
                    onClick={() => openAsset()}
                    className="h-9 rounded-md font-medium underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
                  >
                    Add asset
                  </button>
                </div>
              </>
            )}
            {/* With both, the breakdown above has the total */}
            {!(hasAssets && hasDebts) && (
              <div className="flex min-h-12 items-center justify-between gap-4">
                <div className="text-muted-foreground">Debts today</div>
                {hasDebts ? (
                  <div className="font-medium tabular-nums">−{formatMoney(getTotalOwed(state))}</div>
                ) : (
                  <button
                    type="button"
                    onClick={() => openDebt()}
                    className="h-9 rounded-md font-medium underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
                  >
                    Add debt
                  </button>
                )}
              </div>
            )}
            <Assumption
              label="Yearly return"
              hint={hasAssets ? "On savings and investments" : undefined}
              value={annualReturn}
              format={(amount) => `${amount}%`}
              onChange={(next, key) => updateSettings({ annualReturn: Math.min(next, MAX_ANNUAL_RATE) }, key)}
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
              <div className="font-medium tabular-nums">{formatMoney(contribution.saved)}/mo</div>
            </div>
            {contribution.unplanned < 0 ? (
              <div className="flex min-h-12 items-center justify-between gap-4">
                <div className="text-muted-foreground">Overspending</div>
                <div className="font-medium tabular-nums text-negative">
                  {formatMoney(contribution.unplanned)}/mo
                </div>
              </div>
            ) : (
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
                <span className="text-muted-foreground">
                  Keep what’s left over ({formatMoney(contribution.unplanned)}/mo)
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

        <section className="bg-card p-4 sm:p-6">
          <h2 className="text-base font-semibold">Milestones</h2>
          <ol className="mt-3 divide-y divide-border">
            {milestones.map((milestone) => (
              <li key={milestone.label} className="flex items-center justify-between gap-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">
                    {milestone.label}
                    {milestone.amount > 0 && !milestone.label.startsWith("$") && (
                      <span className="ml-2 font-normal tabular-nums text-muted-foreground">
                        {formatCompactMoney(milestone.amount)}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">{milestone.detail}</p>
                </div>
                <span className="shrink-0 text-right font-medium tabular-nums">
                  {milestone.months === null ? (
                    <span className="font-normal text-muted-foreground">Not on this path</span>
                  ) : (
                    formatDuration(milestone.months)
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section className="bg-card p-4 sm:p-6">
          <h2 className="text-base font-semibold">What spending adds up to</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            If you invested it for {horizon} {horizon === "1" ? "year" : "years"} instead
          </p>
          <ul className="mt-3 space-y-1">
            {habits.map((habit) => (
              <li key={habit.id} className="relative flex h-10 items-center justify-between gap-4 rounded-lg px-2.5 text-sm">
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1 left-0 rounded-md bg-muted"
                  style={{ width: `${(habit.amount / habits[0].amount) * 100}%` }}
                />
                <span className="relative min-w-0 truncate">
                  {habit.label}
                  <span className="ml-2 text-xs tabular-nums text-muted-foreground">
                    {formatMoney(habit.amount)}/mo
                  </span>
                </span>
                <Money whole value={habit.total} className="relative shrink-0 font-medium tabular-nums" />
              </li>
            ))}
            {habits.length === 0 && (
              <li className="text-sm text-muted-foreground">No spending in your plan yet.</li>
            )}
          </ul>
        </section>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        A projection, not a promise. Amounts are in today’s dollars. Assumes steady
        returns, no tax, and that what you save each month rises with inflation
        ({annualInflation}% a year).
      </p>
    </>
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
        {hint && <p id={hintId} className="text-xs">{hint}</p>}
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
