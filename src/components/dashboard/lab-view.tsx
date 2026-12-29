"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion, useInView } from "framer-motion";
import { Car, ChevronDown, ChevronRight, House, Plus, Repeat, ShoppingBag, TrendingDown } from "lucide-react";
import { EmptyView } from "@/components/dashboard/flow-view";
import { NumberField } from "@/components/dashboard/lab-fields";
import type { Box, LabFlowProps } from "@/components/dashboard/lab-flow";
import { LabStart } from "@/components/dashboard/lab-start";
import {
  EASE_OUT,
  getTintColor,
  getScenarioIcon,
  MonthBar,
  OpportunityCost,
  ScenarioIcon,
  Timeline,
  type Lane,
} from "@/components/dashboard/lab-visuals";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
import { WaysToBuy } from "@/components/dashboard/lab-ways";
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
import { getNetWorthOutlook, getTotalOwned } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { createId, getTotalIncome, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import { getDebts } from "@/lib/debt";
import { avoidTints, getStartTint } from "@/lib/lab-colors";
import { useDesignLanguage } from "@/lib/design-language-context";
import {
  addMonths,
  createBlankScenario,
  getAmortization,
  getAnswer,
  getCost,
  getStart,
  getWait,
  hasAmount,
  keepSavingUp,
  simulate,
  summarizeLoan,
  toMonthKey,
  type Answer,
  type ScenarioTemplate,
} from "@/lib/lab";
import {
  DEFAULT_ANNUAL_INFLATION,
  DEFAULT_ANNUAL_RETURN,
  getMonthlyContribution,
  getMonthlySpending,
  MAX_ANNUAL_RATE,
} from "@/lib/projection";
import { setDashboardView } from "@/lib/url-state";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";
import type { PurchaseScenario, Scenario, ScenarioLoan } from "@/types/budget";

const TEMPLATES: { id: ScenarioTemplate; title: string; Icon: typeof Car }[] = [
  { id: "car", title: "Buy a car", Icon: Car },
  { id: "home", title: "Buy a home", Icon: House },
  { id: "purchase", title: "Buy something", Icon: ShoppingBag },
  { id: "pay", title: "Change in pay", Icon: TrendingDown },
  { id: "monthly", title: "New monthly cost", Icon: Repeat },
];

const HORIZONS = ["1", "3", "5", "10", "20", "30"] as const;
type Horizon = (typeof HORIZONS)[number];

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
  original: Scenario;
  /** One editing session undoes as one step. */
  coalesceKey: string;
}

/** Ones made before colours were kept go by their place in the list. */
function tintOf(scenario: Scenario, index: number): number {
  return scenario.tint ?? getStartTint(index);
}

type PendingFlow = Pick<LabFlowProps, "template" | "origin" | "takenTints" | "initial">;

/** Scrolls so a new row can be seen, with as much of the result above it as fits. */
function bringIntoView(id: string): Box | null {
  const row = document.querySelector<HTMLElement>(`[data-scenario-card="${id}"]`);
  if (!row) return null;
  window.scrollTo({ top: 0, behavior: "instant" });
  // Leaves room for the bar at the bottom of a phone. The row may still be opening.
  const height = 76;
  const overlap = row.getBoundingClientRect().top + height + 104 - window.innerHeight;
  if (overlap > 0) window.scrollTo({ top: overlap, behavior: "instant" });
  const { top, left, right } = row.getBoundingClientRect();
  return { top, left, right, bottom: top + height };
}

/** Try a decision on the current plan before making it. */
export function LabView({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state, saveScenario, removeScenario, updateSettings } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const resultRef = useRef<HTMLDivElement>(null);
  const isResultVisible = useInView(resultRef, { margin: "-120px 0px 0px 0px", initial: true });
  // The first frame shows the current plan, so the what-if can bend away from it.
  const [hasOpened, setHasOpened] = useState(false);
  const [horizon, setHorizon] = useState<Horizon>("10");
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [flow, setFlow] = useState<PendingFlow | null>(null);
  // Fetched once Lab is open, so it's ready by the first tap.
  const [Flow, setFlowComponent] = useState<React.ComponentType<LabFlowProps> | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void import("@/components/dashboard/lab-flow").then(({ LabFlow }) => {
      if (isCurrent) setFlowComponent(() => LabFlow);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const saved = state.scenarios ?? NO_SCENARIOS;
  const thisMonth = toMonthKey(new Date());
  const months = Number(horizon) * 12;
  const hasAssets = (state.settings.assets?.length ?? 0) > 0;
  const annualReturn = state.settings.annualReturn ?? DEFAULT_ANNUAL_RETURN;
  const annualInflation = state.settings.annualInflation ?? DEFAULT_ANNUAL_INFLATION;
  const contribution = getMonthlyContribution(state);

  const hasDebts = getDebts(state).length > 0;
  const { netWorth, lockedIn } = useMemo(() => getNetWorthOutlook(state, 720), [state]);
  const assumptions = useMemo(
    () => ({ ...netWorth, lockedIn, months, thisMonth }),
    [netWorth, lockedIn, months, thisMonth],
  );
  const hasCash = state.settings.assets?.some((asset) => asset.kind === "cash");
  const result = useMemo(
    () => simulate({ ...assumptions, scenarios: saved }),
    [assumptions, saved],
  );

  const hasRows = saved.length > 0;
  const isReady = hasRows && flow === null;
  useEffect(() => {
    const timer = window.setTimeout(() => setHasOpened(isReady), isReady ? 120 : 0);
    return () => window.clearTimeout(timer);
  }, [isReady]);

  if (!hasPlanData(state)) {
    return <EmptyView text="Add some income and spending, then try decisions on them here." />;
  }

  const income = getTotalIncome(state);
  const rent =
    state.budgetItems.find(
      (item) => /\b(rent|mortgage)\b/i.test(item.label) && !isSavingsCategory(state, item.categoryId),
    )?.amount ?? 0;

  const add = (
    template: ScenarioTemplate,
    origin: Box,
    tint = getStartTint(TEMPLATES.findIndex(({ id }) => id === template)),
  ) => {
    setEditing(null);
    const takenTints = saved.map(tintOf);
    const scenario = createBlankScenario(template, {
      id: createId(),
      startMonth: addMonths(thisMonth, 1),
      income,
      rent,
    });
    const initial = { ...scenario, tint: avoidTints(tint, takenTints) };
    // Now, while the tap still counts: a phone only opens its keyboard then
    flushSync(() => setFlow({ template, origin, takenTints, initial }));
  };

  const focusRow = (id: string | undefined) => {
    const target =
      document.querySelector<HTMLElement>(`[data-scenario-id="${id}"]`) ??
      document.querySelector<HTMLElement>("[data-lab-add], [data-lab-start]");
    target?.focus({ preventScroll: true });
  };

  const flowDialog = flow && Flow && (
    <Flow
      {...flow}
      assumptions={assumptions}
      income={income}
      rent={rent}
      leftNow={contribution.unplanned}
      onSave={(scenario) => {
        flushSync(() => saveScenario(scenario));
        return bringIntoView(scenario.id);
      }}
      onClosed={() => setFlow(null)}
      onReturnFocus={() => focusRow(flow.initial.id)}
    />
  );

  const open = (scenario: Scenario) => {
    setEditing({
      id: scenario.id,
      original: scenario,
      coalesceKey: `scenario:${createId()}`,
    });
  };

  const change = (scenario: Scenario) => {
    // Nothing to work out while the amount is being retyped.
    if (!hasAmount(scenario)) return;
    const before = saved.find(({ id }) => id === scenario.id);
    saveScenario(keepSavingUp(before, scenario, contribution.unplanned, thisMonth), editing?.coalesceKey);
  };

  const close = () => {
    const id = editing?.id;
    setEditing(null);
    window.setTimeout(() => focusRow(id), 0);
  };

  const remove = (id: string) => {
    removeScenario(id);
    close();
  };

  const cancel = () => {
    if (!editing) return;
    const current = saved.find((scenario) => scenario.id === editing.id);
    if (current !== editing.original) saveScenario(editing.original, editing.coalesceKey);
    close();
  };

  if (!hasRows) {
    return (
      // The flow sits in the same place in both, so it survives the first save
      <>
        {flowDialog}
        <div key="start" ref={heroRef}>
          <LabStart assumptions={assumptions} leftNow={contribution.unplanned} income={income} rent={rent} isPaused={flow !== null} onStart={(origin, tint) => add("purchase", origin, tint)} />
        </div>
      </>
    );
  }

  const active = saved.filter((scenario) => !scenario.isOff);
  const { baseline } = result;
  const values = hasOpened ? result.values : baseline;
  const index = Math.min(scrubbed ?? months, months);
  const leftNow = contribution.unplanned;
  const leftThen = leftNow + (hasOpened ? result.monthlyChange : 0);
  const answer = getAnswer(saved, leftNow, result.monthlyChange);
  const waits = active.flatMap((scenario) => {
    const wait = getWait(scenario, leftNow, assumptions);
    return wait && scenario.kind !== "cash" ? [{ scenario, wait }] : [];
  });
  const colorOf = (id: string) => {
    const index = saved.findIndex((scenario) => scenario.id === id);
    return getTintColor(tintOf(saved[index], index), designLanguage);
  };
  const shares = active
    .filter(({ id }) => result.monthlyShares[id])
    .map((scenario) => ({
      id: scenario.id,
      name: nameOf(scenario),
      color: colorOf(scenario.id),
      amount: hasOpened ? result.monthlyShares[scenario.id] : 0,
    }));
  const loans = active.filter(
    (scenario): scenario is PurchaseScenario & { loan: ScenarioLoan } =>
      scenario.kind !== "cash" && scenario.loan !== undefined,
  );

  return (
    <>
      {flowDialog}
      <StickyResult isShown={!isResultVisible && !flow} answer={answer} leftThen={leftThen} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-12">
        {/* On a wide screen the result stays put while you work through the options. */}
        <div className="min-w-0 lg:[@media(min-height:47rem)]:sticky lg:[@media(min-height:47rem)]:top-20 lg:self-start">
          <div ref={heroRef}>
            <div ref={resultRef}>
              <p className="text-sm text-muted-foreground">
                {answer.label}
              </p>
              <p className={cn("mt-3", answer.isShort && "text-negative")}>
                <Money
                  whole
                  value={hasOpened ? answer.amount : 0}
                  className="display-number block text-[clamp(3rem,15vw,7.5rem)] font-semibold"
                />
              </p>
              <p className="mt-3 min-h-7 text-balance text-lg font-medium sm:text-2xl">
                {active.length === 0 ? "Nothing is switched on." : answer.detail}
              </p>
            </div>
          </div>

          <p className="mt-8 text-sm tabular-nums text-muted-foreground">
            Net worth in {monthName(addMonths(thisMonth, index))}:{" "}
            <span className="font-medium text-foreground">{formatWholeMoney(values[index])}</span>
          </p>
          <ValueChart
            className="mt-3 h-44 sm:h-60"
            label="Net worth with these changes"
            values={values}
            baseline={baseline}
            baselineLabel={active.length === 1 ? "Without it" : "Without these"}
            gapColor={active.length === 1 ? colorOf(active[0].id) : undefined}
            showsGap
            color="var(--foreground)"
            onScrub={setScrubbed}
            describe={(month) =>
              `${monthName(addMonths(thisMonth, month))}: ${formatWholeMoney(values[month])}, or ${formatWholeMoney(baseline[month])} without ${active.length === 1 ? "it" : "these"}`
            }
          />
          <Timeline lanes={active.map((scenario) => ({ ...toLane(scenario, thisMonth, months), color: colorOf(scenario.id) }))} months={months} />
          <div className="mt-1 flex justify-between text-xs text-muted-foreground">
            <span>Today</span>
            <span>{monthName(addMonths(thisMonth, months))}</span>
          </div>
          <Segmented
            label="How far ahead"
            value={horizon}
            onChange={setHorizon}
            className="mt-4 w-full sm:w-auto [&>button]:px-2 sm:[&>button]:px-4"
            options={HORIZONS.map((years) => ({ value: years, label: `${years}Y` }))}
          />
        </div>

        <div className="min-w-0 space-y-6">
          <section>
            <h2 className="text-xl font-semibold tracking-tight">What if…</h2>
            <div className="mt-1">
              <AnimatePresence initial={false}>
                {saved.map((scenario) => (
                  <Reveal key={scenario.id}>
                    <div
                      data-scenario-card={scenario.id}
                      className="mt-2 overflow-hidden rounded-2xl border border-border bg-card transition-[border-color] duration-200"
                      style={{
                        backgroundImage: `radial-gradient(28rem 9rem at 0% 0%, color-mix(in oklab, ${colorOf(scenario.id)} ${scenario.isOff ? 0 : 11}%, transparent), transparent)`,
                      }}
                    >
                    <AnimatePresence initial={false}>
                      {editing?.id === scenario.id ? (
                        <Reveal key={editing.coalesceKey}>
                          <ScenarioEditor
                            scenario={scenario}
                            color={colorOf(scenario.id)}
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
                            color={colorOf(scenario.id)}
                            thisMonth={thisMonth}
                            cost={describeCost(scenario)}
                            onOpen={() => open(scenario)}
                            onToggle={(isOn) => saveScenario({ ...scenario, isOff: !isOn })}
                          />
                        </Reveal>
                      )}
                    </AnimatePresence>
                    </div>
                  </Reveal>
                ))}
              </AnimatePresence>
            </div>
            {/* Not modal, which would hold on to focus that the flow's first field needs */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  data-lab-add=""
                  className="mt-2 -ml-1 text-muted-foreground hover:text-foreground pointer-coarse:h-11"
                >
                  <Plus /> Try something else
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
                {TEMPLATES.map(({ id, title, Icon }) => (
                  <DropdownMenuItem
                    key={id}
                    onSelect={() => {
                      const button = document.querySelector("[data-lab-add]");
                      if (button) add(id, button.getBoundingClientRect());
                    }}
                  >
                    <Icon className="size-4" /> {title}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </section>

          {waits.map(({ scenario, wait }) => (
            <section key={scenario.id}>
              <h3 className="mb-3 font-medium">{nameOf(scenario)}: now or later?</h3>
              <WaysToBuy
                {...wait}
                scenario={scenario}
                leftNow={leftNow}
                thisMonth={thisMonth}
                color={colorOf(scenario.id)}
                onChoose={(next) => saveScenario(next, `scenario-saving:${scenario.id}`)}
              />
            </section>
          ))}
          <section className="border-t border-border pt-5 text-sm sm:text-base">
            <MonthBar
              income={income}
              spending={getMonthlySpending(state)}
              saving={contribution.saved}
              leftNow={leftNow}
              leftThen={leftThen}
              shares={shares}
            />
            <div className="mt-4 divide-y divide-border border-t border-border">
              {(result.upfront > 0 || loans.length > 0) && (
                <dl className="divide-y divide-border">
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
                      <Money whole value={result.upfront} />
                    </Figure>
                  )}
                  {loans.length > 0 && (
                    <>
                      <Figure label={loans.length > 1 ? "Loan payments" : "Loan payment"}>
                        <Money whole value={result.loanPayments} />
                        /mo
                      </Figure>
                      <Figure label="Interest in total">
                        <Money whole value={result.interest} />
                      </Figure>
                    </>
                  )}
                </dl>
              )}
              {loans.map((scenario) => (
                <LoanDetails
                  key={scenario.id}
                  scenario={scenario}
                />
              ))}
              {/* Everyday spending doesn't need this. Only what takes more than a month's spare money */}
              {result.opportunityCost > 0.5 && result.spent > Math.max(0, leftNow) && (
                <OpportunityCost
                  spent={result.spent}
                  missed={result.opportunityCost}
                  annualReturn={hasCash ? undefined : annualReturn}
                  years={yearsLabel(horizon)}
                />
              )}
              <div className="grid grid-cols-2 gap-2 pt-4">
                {hasAssets ? (
                  <button
                    type="button"
                    onClick={() => setDashboardView("future")}
                    className="group/own min-w-0 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="mb-1 block truncate text-xs text-muted-foreground">What you own today</span>
                    <span className="flex h-10 items-center justify-between gap-2 rounded-md border border-border px-3 text-base tabular-nums transition-colors group-hover/own:bg-muted/60 md:text-sm pointer-coarse:h-11">
                      <span className="truncate">{formatWholeMoney(getTotalOwned(state))}</span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </span>
                  </button>
                ) : (
                  <NumberField
                    label={hasDebts ? "What you own today" : "Net worth today"}
                    value={state.settings.currentNetWorth ?? 0}
                    allowNegative
                    onChange={(currentNetWorth) => updateSettings({ currentNetWorth }, "lab:net-worth")}
                  />
                )}
                <NumberField
                  label="Yearly return"
                  unit="percent"
                  value={annualReturn}
                  onChange={(next) =>
                    updateSettings({ annualReturn: Math.min(next, MAX_ANNUAL_RATE) }, "lab:return")
                  }
                />
              </div>
            </div>
          </section>
        </div>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        An estimate, not advice. Your plan itself doesn’t change. Amounts are in today’s dollars,
        with steady returns, {annualInflation}% inflation a year and no tax. Loan payments stay
        fixed, so inflation makes them lighter over time.
      </p>
    </>
  );
}

/** On a phone, the answer follows you down to the sliders that change it. */
function StickyResult({
  isShown,
  answer,
  leftThen,
}: {
  isShown: boolean;
  answer: Answer;
  leftThen: number;
}) {
  return (
    <AnimatePresence>
      {isShown && (
        <motion.div
          aria-hidden="true"
          initial={{ y: -20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -20, opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          className="fixed inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top))] z-30 border-b border-border bg-background/90 backdrop-blur-xl lg:hidden"
        >
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
            <p className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <Money whole value={answer.amount} className="text-lg font-semibold tracking-tight tabular-nums" />
              <span className="truncate text-xs text-muted-foreground">{answer.label.toLowerCase()}</span>
            </p>
            <p className="flex shrink-0 items-baseline gap-1.5">
              <Money
                whole
                value={Math.abs(leftThen)}
                className={cn("text-lg font-semibold tracking-tight tabular-nums", leftThen < 0 && "text-negative")}
              />
              <span className="text-xs text-muted-foreground">{leftThen < 0 ? "short/mo" : "left/mo"}</span>
            </p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Where a scenario sits on the timeline, and what it says there. */
function toLane(scenario: Scenario, thisMonth: string, months: number): Omit<Lane, "color"> {
  const from = getStart(scenario, thisMonth);
  const on = (month: number) => monthName(addMonths(thisMonth, month), "short");
  const base = { id: scenario.id, name: nameOf(scenario), from };
  if (scenario.kind === "cash") {
    return scenario.repeats === "monthly"
      ? { ...base, to: months, detail: `from ${on(from)}` }
      : { ...base, to: from, detail: `in ${on(from)}` };
  }
  if (!scenario.loan) return { ...base, to: from, detail: `in ${on(from)}` };
  const to = from + scenario.loan.months;
  return { ...base, to, detail: `paid off ${on(to)}` };
}

/** The figure beside its name: what it takes in all, or in a year. */
function describeCost(scenario: Scenario): string {
  if (scenario.kind !== "cash") {
    return formatWholeMoney(scenario.kind === "home" ? scenario.price : getCost(scenario).total);
  }
  return scenario.repeats === "monthly" ? `${signed(scenario.amount * 12)}/yr` : signed(scenario.amount);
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
  color,
  thisMonth,
  cost,
  onOpen,
  onToggle,
}: {
  scenario: Scenario;
  color: string;
  thisMonth: string;
  cost: string;
  onOpen: () => void;
  onToggle: (isOn: boolean) => void;
}) {
  const name = nameOf(scenario);
  const details = describe(scenario, thisMonth);
  return (
    <div className="flex items-center pr-1.5">
      <button
        type="button"
        data-scenario-id={scenario.id}
        onClick={onOpen}
        aria-label={`Edit ${name}: ${details}`}
        className="flex min-h-[4.5rem] min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center gap-3 transition-opacity duration-200",
            scenario.isOff && "opacity-50",
          )}
        >
          <ScenarioIcon Icon={getScenarioIcon(scenario)} color={color} />
          <span className="min-w-0 flex-1">
            <span className="flex justify-between gap-3 font-medium">
              <span className="min-w-0 truncate">{name}</span>
              <span className="shrink-0 tabular-nums">{cost}</span>
            </span>
            <span className="mt-0.5 block truncate text-xs tabular-nums text-muted-foreground">{details}</span>
          </span>
        </span>
      </button>
      <label className="relative flex h-11 shrink-0 cursor-pointer items-center px-2">
        <input
          type="checkbox"
          checked={!scenario.isOff}
          onChange={(event) => onToggle(event.target.checked)}
          aria-label={`Include ${name}`}
          className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className="relative h-6 w-10 rounded-full bg-[var(--track)] transition-colors duration-200 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow-sm after:transition-transform after:duration-200 after:ease-out peer-checked:bg-[var(--switch)] peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card"
          style={{ "--switch": color } as React.CSSProperties}
        />
      </label>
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
}: {
  scenario: PurchaseScenario & { loan: ScenarioLoan };
}) {
  const name = nameOf(scenario);
  const years = getAmortization(scenario, scenario.loan);
  return (
    <div className="py-3">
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
