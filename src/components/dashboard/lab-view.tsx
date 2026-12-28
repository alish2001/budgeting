"use client";

import { useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Car, ChevronDown, House, Plus, Repeat, ShoppingBag, TrendingDown } from "lucide-react";
import { EmptyView } from "@/components/dashboard/flow-view";
import { NumberField } from "@/components/dashboard/lab-fields";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
import { ScenarioEditor } from "@/components/dashboard/scenario-editor";
import { Segmented } from "@/components/dashboard/segmented";
import { ValueChart } from "@/components/dashboard/value-chart";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBudget } from "@/lib/budget-context";
import { createId, getTotalIncome, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import {
  addMonths,
  compareWithPayingUpfront,
  createScenario,
  getAmortization,
  getStart,
  hasAmount,
  simulate,
  summarizeLoan,
  toMonthKey,
  type ScenarioTemplate,
} from "@/lib/lab";
import {
  DEFAULT_ANNUAL_INFLATION,
  DEFAULT_ANNUAL_RETURN,
  getMonthlyContribution,
  MAX_ANNUAL_RATE,
} from "@/lib/projection";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";
import type { PurchaseScenario, Scenario, ScenarioLoan } from "@/types/budget";

const HORIZONS = ["1", "3", "5", "10", "20", "30"] as const;
type Horizon = (typeof HORIZONS)[number];

const TEMPLATES: { id: ScenarioTemplate; title: string; example: string; Icon: typeof Car }[] = [
  { id: "purchase", title: "Buy something", example: "A mattress, a laptop, a trip", Icon: ShoppingBag },
  { id: "car", title: "Buy a car", example: "In full, or financed", Icon: Car },
  { id: "home", title: "Buy a home", example: "Mortgage, upkeep, rent saved", Icon: House },
  { id: "pay", title: "Change in pay", example: "A pay cut, a raise, a bonus", Icon: TrendingDown },
  { id: "monthly", title: "New monthly cost", example: "A move, daycare, a membership", Icon: Repeat },
];

const NO_SCENARIOS: Scenario[] = [];

function monthName(key: string, month: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-US", { month, year: "numeric" }).format(
    new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1),
  );
}

function nameOf(scenario: Scenario): string {
  return scenario.label.trim() || (scenario.kind === "cash" ? "Untitled change" : "Untitled purchase");
}

function yearsLabel(horizon: Horizon): string {
  return `${horizon} ${horizon === "1" ? "year" : "years"}`;
}

/** "−$500" or "+$500": the sign is the point, so it is always there. */
function signed(amount: number, format = formatWholeMoney): string {
  return `${amount < 0 ? "−" : "+"}${format(Math.abs(amount))}`;
}

/** The scenario being edited, and how to put it back. */
interface Editing {
  id: string;
  /** Null for a new one. */
  original: Scenario | null;
  /** One editing session undoes as one step. */
  coalesceKey: string;
}

/** Try a decision on the current plan before making it. */
export function LabView({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state, saveScenario, removeScenario, updateSettings } = useBudget();
  const [horizon, setHorizon] = useState<Horizon>("10");
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // A new scenario without an amount yet has nothing worth saving.
  const [unsaved, setUnsaved] = useState<Scenario | null>(null);

  const saved = state.scenarios ?? NO_SCENARIOS;
  const rows = unsaved ? [...saved, unsaved] : saved;
  const thisMonth = toMonthKey(new Date());
  const months = Number(horizon) * 12;
  const start = state.settings.currentNetWorth ?? 0;
  const annualReturn = state.settings.annualReturn ?? DEFAULT_ANNUAL_RETURN;
  const annualInflation = state.settings.annualInflation ?? DEFAULT_ANNUAL_INFLATION;
  const contribution = getMonthlyContribution(state);
  const monthly = contribution.total;

  const assumptions = useMemo(
    () => ({ start, monthly, annualReturn, annualInflation, months, thisMonth }),
    [start, monthly, annualReturn, annualInflation, months, thisMonth],
  );
  const result = useMemo(
    () => simulate({ ...assumptions, scenarios: saved }),
    [assumptions, saved],
  );

  if (!hasPlanData(state)) {
    return <EmptyView text="Add some income and spending, then try decisions on them here." />;
  }

  const add = (template: ScenarioTemplate) => {
    const rent = state.budgetItems.find(
      (item) => /\b(rent|mortgage)\b/i.test(item.label) && !isSavingsCategory(state, item.categoryId),
    );
    const scenario = createScenario(template, {
      id: createId(),
      startMonth: addMonths(thisMonth, 1),
      income: getTotalIncome(state),
      rent: rent?.amount ?? 0,
    });
    const coalesceKey = `scenario:${scenario.id}`;
    setEditing({ id: scenario.id, original: null, coalesceKey });
    if (hasAmount(scenario)) {
      setUnsaved(null);
      saveScenario(scenario, coalesceKey);
    } else {
      setUnsaved(scenario);
    }
  };

  const open = (scenario: Scenario) => {
    setUnsaved(null);
    setEditing({
      id: scenario.id,
      original: scenario,
      coalesceKey: `scenario:${createId()}`,
    });
  };

  const change = (scenario: Scenario) => {
    if (hasAmount(scenario)) {
      setUnsaved(null);
      saveScenario(scenario, editing?.coalesceKey);
    } else if (unsaved?.id === scenario.id) {
      setUnsaved(scenario);
    }
  };

  const close = () => {
    const id = editing?.id;
    setEditing(null);
    setUnsaved(null);
    window.setTimeout(() => {
      const target =
        document.querySelector<HTMLElement>(`[data-scenario-id="${id}"]`) ??
        document.querySelector<HTMLElement>("[data-lab-add]");
      target?.focus();
    }, 0);
  };

  const remove = (id: string) => {
    if (saved.some((scenario) => scenario.id === id)) removeScenario(id);
    close();
  };

  const cancel = () => {
    if (!editing) return;
    const current = saved.find((scenario) => scenario.id === editing.id);
    if (!editing.original) return remove(editing.id);
    if (current !== editing.original) saveScenario(editing.original, editing.coalesceKey);
    close();
  };

  if (rows.length === 0) {
    return (
      <div ref={heroRef}>
        <h2 className="display-number text-[clamp(2.5rem,10vw,5rem)] font-semibold">What if…</h2>
        <p className="mt-3 max-w-prose text-muted-foreground">
          Try a decision on your plan before you make it. See what it does to your month, and what it
          costs you down the road.
        </p>
        <ul className="mt-8 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {TEMPLATES.map(({ id, title, example, Icon }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => add(id)}
                className="flex w-full items-center gap-4 rounded-2xl border border-border bg-card p-4 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{example}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const active = saved.filter((scenario) => !scenario.isOff);
  const { values, baseline } = result;
  const index = Math.min(scrubbed ?? months, months);
  const difference = values[index] - baseline[index];
  const isAhead = Math.round(difference) >= 0;
  const leftNow = contribution.unplanned;
  const leftThen = leftNow + result.monthlyChange;
  const loans = active.filter(
    (scenario): scenario is PurchaseScenario & { loan: ScenarioLoan } =>
      scenario.kind !== "cash" && scenario.loan !== undefined,
  );

  return (
    <>
      <div ref={heroRef}>
        <p className="text-sm text-muted-foreground">
          By {monthName(addMonths(thisMonth, index))} you’d be
        </p>
        <p className="mt-3 flex flex-wrap items-baseline gap-x-3">
          <Money
            whole
            value={Math.abs(difference)}
            className="display-number block text-[clamp(3rem,13vw,6.5rem)] font-semibold"
          />
          <span
            className={cn(
              "text-xl font-medium sm:text-3xl",
              Math.round(difference) === 0
                ? "text-muted-foreground"
                : isAhead
                  ? "text-positive"
                  : "text-negative",
            )}
          >
            {isAhead ? "ahead" : "behind"}
          </span>
        </p>
        <p className="mt-3 min-h-5 text-sm tabular-nums text-muted-foreground">
          {active.length === 0 ? (
            "Nothing is switched on, so this is your current plan."
          ) : (
            <>
              <span className="font-medium text-foreground">{formatWholeMoney(values[index])}</span>{" "}
              instead of {formatWholeMoney(baseline[index])} on your current plan
            </>
          )}
        </p>
      </div>

      <ValueChart
        className="mt-6 h-44 sm:h-72"
        values={values}
        baseline={baseline}
        baselineLabel="Current plan"
        color={values[months] >= start ? "var(--positive)" : "var(--negative)"}
        onScrub={setScrubbed}
        describe={(month) =>
          `${monthName(addMonths(thisMonth, month))}: ${formatWholeMoney(values[month])}, or ${formatWholeMoney(baseline[month])} on your current plan`
        }
      />
      <div className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>Today</span>
        <span>{monthName(addMonths(thisMonth, months))}</span>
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
        <section className="bg-card p-4 sm:p-6">
          <h2 className="text-base font-semibold">What if…</h2>
          <div className="mt-3">
            <AnimatePresence initial={false}>
              {rows.map((scenario) => (
                <Reveal key={scenario.id}>
                  <AnimatePresence initial={false}>
                    {editing?.id === scenario.id ? (
                      <Reveal key={editing.coalesceKey}>
                        <ScenarioEditor
                          scenario={scenario}
                          isNew={editing.original === null}
                          thisMonth={thisMonth}
                          onChange={change}
                          onDone={close}
                          onCancel={cancel}
                          onRemove={() => remove(scenario.id)}
                        />
                      </Reveal>
                    ) : (
                      <Reveal key="summary">
                        <ScenarioRow
                          scenario={scenario}
                          thisMonth={thisMonth}
                          impact={impactOf(scenario, assumptions)}
                          onOpen={() => open(scenario)}
                          onToggle={(isOn) => saveScenario({ ...scenario, isOff: !isOn })}
                        />
                      </Reveal>
                    )}
                  </AnimatePresence>
                </Reveal>
              ))}
            </AnimatePresence>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                data-lab-add=""
                className="mt-1 -ml-1 text-muted-foreground hover:text-foreground pointer-coarse:h-11"
              >
                <Plus /> Try something else
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
              {TEMPLATES.map(({ id, title, Icon }) => (
                <DropdownMenuItem key={id} onSelect={() => add(id)}>
                  <Icon className="size-4" /> {title}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </section>

        <section className="bg-card p-4 sm:p-6">
          <h2 className="text-base font-semibold">What it comes to</h2>
          <dl className="mt-3 divide-y divide-border text-sm">
            <Figure
              label="Left over each month"
              detail={
                leftThen < 0
                  ? "More than you bring in. Something else would have to give."
                  : result.monthlyChange < 0
                    ? "At its tightest"
                    : undefined
              }
            >
              <span className="font-normal text-muted-foreground">
                {formatWholeMoney(leftNow)} <span aria-hidden="true">→</span>
                <span className="sr-only">becomes</span>{" "}
              </span>
              <span className={cn(leftThen < 0 && "text-negative")}>{formatWholeMoney(leftThen)}</span>
            </Figure>
            {result.upfront > 0 && (
              <Figure
                label="Paid up front"
                detail={
                  result.shortfall
                    ? `${formatWholeMoney(result.shortfall.amount)} more than you’d have by ${monthName(addMonths(thisMonth, result.shortfall.month))}`
                    : undefined
                }
                isWarning={result.shortfall !== null}
              >
                {formatWholeMoney(result.upfront)}
              </Figure>
            )}
            {loans.length > 0 && (
              <>
                <Figure label={loans.length > 1 ? "Loan payments" : "Loan payment"}>
                  {formatWholeMoney(result.loanPayments)}/mo
                </Figure>
                <Figure label="Interest in total">{formatWholeMoney(result.interest)}</Figure>
              </>
            )}
            {result.opportunityCost > 0.5 && (
              <Figure
                label="Opportunity cost"
                detail={`Growth after inflation you’d miss over ${yearsLabel(horizon)} by not investing the money at ${annualReturn}%`}
              >
                {formatWholeMoney(result.opportunityCost)}
              </Figure>
            )}
          </dl>
          {loans.map((scenario) => (
            <LoanDetails
              key={scenario.id}
              scenario={scenario}
              ahead={
                scenario.kind === "purchase"
                  ? compareWithPayingUpfront(scenario, assumptions)
                  : null
              }
              horizon={horizon}
            />
          ))}
          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-4">
            <NumberField
              label="Net worth today"
              value={start}
              allowNegative
              onChange={(currentNetWorth) => updateSettings({ currentNetWorth }, "lab:net-worth")}
            />
            <NumberField
              label="Yearly return"
              unit="percent"
              value={annualReturn}
              onChange={(next) => updateSettings({ annualReturn: Math.min(next, MAX_ANNUAL_RATE) }, "lab:return")}
            />
          </div>
        </section>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        An estimate, not advice. Your plan itself doesn’t change. Amounts are in today’s dollars,
        with steady returns, {annualInflation}% inflation a year and no tax. Loan payments stay
        fixed, so inflation makes them lighter over time.
      </p>
    </>
  );
}

/** What one scenario does by itself, whether or not it is switched on. */
function impactOf(
  scenario: Scenario,
  assumptions: Omit<Parameters<typeof simulate>[0], "scenarios">,
): number {
  const { values, baseline } = simulate({
    ...assumptions,
    scenarios: [{ ...scenario, isOff: false }],
  });
  return values[assumptions.months] - baseline[assumptions.months];
}

function describe(scenario: Scenario, thisMonth: string): string {
  const startsAt = monthName(addMonths(thisMonth, getStart(scenario, thisMonth)), "short");
  if (scenario.kind === "cash") {
    const amount = signed(scenario.amount, formatMoney);
    return scenario.repeats === "monthly" ? `${amount}/mo from ${startsAt}` : `${amount} in ${startsAt}`;
  }
  if (!scenario.loan) return `${formatWholeMoney(scenario.price)} in ${startsAt}`;
  return `${formatWholeMoney(summarizeLoan(scenario, scenario.loan).payment)}/mo from ${startsAt}`;
}

function ScenarioRow({
  scenario,
  thisMonth,
  impact,
  onOpen,
  onToggle,
}: {
  scenario: Scenario;
  thisMonth: string;
  impact: number;
  onOpen: () => void;
  onToggle: (isOn: boolean) => void;
}) {
  const name = nameOf(scenario);
  const details = describe(scenario, thisMonth);
  return (
    <div className="flex items-center">
      <label className="-ml-2.5 flex size-10 shrink-0 cursor-pointer items-center justify-center pointer-coarse:size-11">
        <input
          type="checkbox"
          checked={!scenario.isOff}
          onChange={(event) => onToggle(event.target.checked)}
          aria-label={`Include ${name}`}
          className="size-5 accent-foreground"
        />
      </label>
      <button
        type="button"
        data-scenario-id={scenario.id}
        onClick={onOpen}
        aria-label={`Edit ${name}: ${details}`}
        className={cn(
          "flex min-h-14 min-w-0 flex-1 items-center justify-between gap-4 rounded-lg px-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          scenario.isOff && "text-muted-foreground",
        )}
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">{name}</span>
          <span className="block truncate text-xs tabular-nums text-muted-foreground">{details}</span>
        </span>
        <span className="shrink-0 font-medium tabular-nums">{signed(impact)}</span>
      </button>
    </div>
  );
}

function Figure({
  label,
  detail,
  isWarning,
  children,
}: {
  label: string;
  detail?: string;
  isWarning?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 py-2">
      <dt className="min-w-0 text-muted-foreground">
        {label}
        {detail && (
          <span className={cn("block text-xs", isWarning && "text-negative")}>{detail}</span>
        )}
      </dt>
      <dd className="shrink-0 text-right font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function LoanDetails({
  scenario,
  ahead,
  horizon,
}: {
  scenario: PurchaseScenario & { loan: ScenarioLoan };
  /** Compared with paying in full. Null when that isn't a realistic option. */
  ahead: number | null;
  horizon: Horizon;
}) {
  const name = nameOf(scenario);
  const years = getAmortization(scenario, scenario.loan);
  return (
    <div className="border-t border-border py-3 text-sm">
      {ahead !== null && (
        <p className="mb-1 text-muted-foreground">
          Financing {name} leaves you{" "}
          <span className="font-medium text-foreground">
            {formatWholeMoney(Math.abs(ahead))} {ahead < 0 ? "behind" : "ahead of"}
          </span>{" "}
          paying in full, after {yearsLabel(horizon)}.
        </p>
      )}
      <details className="group/schedule">
        <summary className="flex h-8 cursor-pointer list-none items-center gap-1 rounded font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
          <span className="truncate">{name}: payoff schedule</span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/schedule:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <table className="mt-1 w-full text-right text-xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr className="h-8">
              <th scope="col" className="text-left font-normal">Year</th>
              <th scope="col" className="font-normal">Interest</th>
              <th scope="col" className="font-normal">Paid off</th>
              <th scope="col" className="font-normal">Still owed</th>
            </tr>
          </thead>
          <tbody>
            {years.map((year) => (
              <tr key={year.year} className="h-8 border-t border-border">
                <th scope="row" className="text-left font-normal text-muted-foreground">{year.year}</th>
                <td>{formatWholeMoney(year.interest)}</td>
                <td>{formatWholeMoney(year.principal)}</td>
                <td className="font-medium">{formatWholeMoney(year.owed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
