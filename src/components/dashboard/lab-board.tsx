"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useInView } from "framer-motion";
import { ChevronDown, Share2 } from "lucide-react";
import { LabChart, MonthAxis } from "@/components/dashboard/lab-chart";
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
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import { WaysToBuy } from "@/components/dashboard/lab-ways";
import { ScenarioEditor } from "@/components/dashboard/scenario-editor";
import { Segmented } from "@/components/dashboard/segmented";
import { Button } from "@/components/ui/button";
import { createId } from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import {
  addMonths,
  getAmortization,
  getBreakdown,
  getExpectedVests,
  getGrantOutcome,
  getPayChange,
  getSharesOutcome,
  isPurchase,
  getAnswer,
  getCost,
  getStart,
  getWait,
  hasAmount,
  monthName,
  nameOf,
  keepSavingUp,
  simulate,
  summarizeLoan,
  VOICES,
  type Answer,
  type Voice,
} from "@/lib/lab";
import { tintOf } from "@/lib/lab-colors";
import { REGIONS, TAX_YEAR } from "@/lib/canada-tax";
import type { LabOwn } from "@/lib/lab-own";
import { countShares, describeMonths } from "@/lib/stock";
import { getProjection, type LabBasis } from "@/lib/lab-share";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";
import type { GrantScenario, PayScenario, PurchaseScenario, Scenario, ScenarioLoan, SharesScenario } from "@/types/budget";

const HORIZONS = ["1", "3", "5", "10", "20", "30"] as const;
export type Horizon = (typeof HORIZONS)[number];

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

/** Puts the keyboard back on a scenario, or on the way to add one. */
export function focusRow(id: string | undefined): void {
  const target =
    document.querySelector<HTMLElement>(`[data-scenario-id="${id}"]`) ??
    document.querySelector<HTMLElement>("[data-lab-add], [data-lab-start]");
  target?.focus({ preventScroll: true });
}

interface LabBoardProps {
  /** What scenarios about pay and stock can be tied to. Unset for someone else’s. */
  own?: LabOwn;
  basis: LabBasis;
  scenarios: Scenario[];
  onSave: (scenario: Scenario, coalesceKey?: string) => void;
  onRemove: (id: string) => void;
  horizon: Horizon;
  onHorizonChange: (horizon: Horizon) => void;
  /** Whose money it is, for the person reading. */
  voice?: Voice;
  /** Something full screen is on top. The result waits for it to go. */
  isCovered?: boolean;
  heroRef?: React.Ref<HTMLDivElement>;
  onShare?: () => void;
  /** The way to add a scenario. Call what it's given to close an open editor first. */
  renderAdd?: (closeEditor: () => void) => React.ReactNode;
  assumptionFields?: React.ReactNode;
  note: React.ReactNode;
}

/** What the scenarios do, next to the scenarios themselves. Your own, or ones you were sent. */
export function LabBoard({
  own,
  basis,
  scenarios,
  onSave,
  onRemove,
  horizon,
  onHorizonChange,
  voice = "you",
  isCovered = false,
  heroRef,
  onShare,
  renderAdd,
  assumptionFields,
  note,
}: LabBoardProps) {
  const { designLanguage } = useDesignLanguage();
  const resultRef = useRef<HTMLDivElement>(null);
  const isResultVisible = useInView(resultRef, { margin: "-120px 0px 0px 0px", initial: true });
  // The first frame shows the current plan, so the what-if can bend away from it.
  const [hasOpened, setHasOpened] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const { month: thisMonth, left: leftNow } = basis;
  const months = Number(horizon) * 12;
  const assumptions = useMemo(() => getProjection(basis, months), [basis, months]);
  const result = useMemo(() => simulate({ ...assumptions, scenarios }), [assumptions, scenarios]);

  useEffect(() => {
    const timer = window.setTimeout(() => setHasOpened(!isCovered), isCovered ? 0 : 120);
    return () => window.clearTimeout(timer);
  }, [isCovered]);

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
    const before = scenarios.find(({ id }) => id === scenario.id);
    onSave(keepSavingUp(before, scenario, leftNow, thisMonth), editing?.coalesceKey);
  };

  const close = () => {
    const id = editing?.id;
    setEditing(null);
    window.setTimeout(() => focusRow(id), 0);
  };

  const remove = (id: string) => {
    onRemove(id);
    close();
  };

  const cancel = () => {
    if (!editing) return;
    const current = scenarios.find((scenario) => scenario.id === editing.id);
    if (current !== editing.original) onSave(editing.original, editing.coalesceKey);
    close();
  };

  const active = scenarios.filter((scenario) => !scenario.isOff);
  const { baseline } = result;
  const values = hasOpened ? result.values : baseline;
  const leftThen = leftNow + (hasOpened ? result.monthlyChange : 0);
  const answer = getAnswer(scenarios, leftNow, result.monthlyChange, voice);
  const waits = active.flatMap((scenario) => {
    const wait = getWait(scenario, leftNow, assumptions);
    // Without a net worth there's no telling whether the money is there already
    if (!basis.worth && !wait?.now.loan) return [];
    return wait && isPurchase(scenario) ? [{ scenario, wait }] : [];
  });
  const colorOf = (id: string) => {
    const index = scenarios.findIndex((scenario) => scenario.id === id);
    return getTintColor(tintOf(scenarios[index], index), designLanguage);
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
      isPurchase(scenario) && scenario.loan !== undefined,
  );
  const taxed = active.filter(
    (scenario) => scenario.kind === "pay" || scenario.kind === "shares" || scenario.kind === "grant",
  );
  // Only known along with what there is to spend
  const shortfall = basis.worth ? result.shortfall : null;

  return (
    <>
      <StickyResult isShown={!isResultVisible && !isCovered} answer={answer} leftThen={leftThen} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-12">
        {/* On a wide screen the result stays put while you work through the options. */}
        <div className="min-w-0 lg:[@media(min-height:53rem)]:sticky lg:[@media(min-height:53rem)]:top-20 lg:self-start">
          <div ref={heroRef}>
            <div ref={resultRef}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">{answer.label}</p>
                {onShare && active.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    // Wider screens have one in the top bar
                    className="-my-3 h-11 rounded-full sm:hidden"
                    onClick={onShare}
                    aria-label="Share this simulation"
                  >
                    <Share2 /> Share
                  </Button>
                )}
              </div>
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

          {basis.worth ? (
            <LabChart
              className="mt-8"
              chartClassName="h-44 sm:h-52"
              values={values}
              baseline={baseline}
              thisMonth={thisMonth}
              color={active.length === 1 ? colorOf(active[0].id) : "var(--foreground)"}
              without={active.length === 1 ? "it" : "these"}
            />
          ) : (
            <div className="h-6" />
          )}
          {/* On the chart's own months, clear of its amounts */}
          <div className={cn(basis.worth && "pl-12")}>
            <Timeline lanes={active.map((scenario) => ({ ...toLane(scenario, thisMonth, months), color: colorOf(scenario.id) }))} months={months} />
            <MonthAxis months={months} thisMonth={thisMonth} start={voice === "you" ? "Today" : monthName(thisMonth, "short")} />
          </div>
          <Segmented
            label="How far ahead"
            value={horizon}
            onChange={onHorizonChange}
            className="mt-4 w-full sm:w-auto [&>button]:px-2 sm:[&>button]:px-4"
            options={HORIZONS.map((years) => ({ value: years, label: `${years}Y` }))}
          />
        </div>

        <div className="min-w-0 space-y-6">
          <section>
            <h2 className="text-xl font-semibold tracking-tight">What if…</h2>
            <div className="mt-1">
              <AnimatePresence initial={false}>
                {scenarios.map((scenario) => (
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
                            own={own}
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
                            onToggle={(isOn) => onSave({ ...scenario, isOff: !isOn })}
                          />
                        </Reveal>
                      )}
                    </AnimatePresence>
                    </div>
                  </Reveal>
                ))}
              </AnimatePresence>
            </div>
            {renderAdd?.(() => setEditing(null))}
          </section>

          {waits.map(({ scenario, wait }) => (
            <section key={scenario.id}>
              <h3 className="mb-3 font-medium">{nameOf(scenario)}: now or later?</h3>
              <WaysToBuy
                {...wait}
                scenario={scenario}
                leftNow={leftNow}
                thisMonth={thisMonth}
                voice={voice}
                color={colorOf(scenario.id)}
                onChoose={(next) => onSave(next, `scenario-saving:${scenario.id}`)}
              />
            </section>
          ))}
          <section className="border-t border-border pt-5 text-sm sm:text-base">
            <MonthBar
              income={basis.income}
              spending={basis.spending}
              saving={basis.saved}
              leftNow={leftNow}
              leftThen={leftThen}
              shares={shares}
              voice={voice}
            />
            <div className="mt-4 divide-y divide-border border-t border-border">
              {(result.upfront > 0 || loans.length > 0) && (
                <dl className="divide-y divide-border">
                  {result.upfront > 0 && (
                    <Figure
                      label="Paid up front"
                      detail={
                        shortfall
                          ? `${formatWholeMoney(shortfall.amount)} more than ${VOICES[voice].would} have by ${monthName(addMonths(thisMonth, shortfall.month))}`
                          : undefined
                      }
                      isWarning={shortfall !== null}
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
              {taxed.map((scenario) => (
                <Breakdown key={scenario.id} scenario={scenario} thisMonth={thisMonth} />
              ))}
              {/* Everyday spending doesn't need this. Only what takes more than a month's spare money */}
              {basis.worth && result.opportunityCost > 0.5 && result.spent > Math.max(0, leftNow) && (
                <OpportunityCost
                  spent={result.spent}
                  missed={result.opportunityCost}
                  annualReturn={basis.worth.hasCash ? undefined : basis.worth.projection.annualReturn}
                  years={yearsLabel(horizon)}
                />
              )}
              {assumptionFields}
            </div>
          </section>
        </div>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">{note}</p>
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
  if (scenario.kind === "grant") {
    const to = from + scenario.vesting.months;
    return { ...base, to, detail: `vested ${on(to)}` };
  }
  if (!isPurchase(scenario)) {
    return scenario.kind === "pay" || (scenario.kind === "cash" && scenario.repeats === "monthly")
      ? { ...base, to: months, detail: `from ${on(from)}` }
      : { ...base, to: from, detail: `in ${on(from)}` };
  }
  if (!scenario.loan) return { ...base, to: from, detail: `in ${on(from)}` };
  const to = from + scenario.loan.months;
  return { ...base, to, detail: `paid off ${on(to)}` };
}

/** The figure beside its name: what it takes in all, or in a year. */
function describeCost(scenario: Scenario): string {
  if (scenario.kind === "pay") return `${signed(getPayChange(scenario).takeHome)}/yr`;
  if (scenario.kind === "shares") return signed(getSharesOutcome(scenario).after);
  if (scenario.kind === "grant") return signed(getGrantOutcome(scenario).after);
  if (scenario.kind !== "cash") {
    return formatWholeMoney(scenario.kind === "home" ? scenario.price : getCost(scenario).total);
  }
  return scenario.repeats === "monthly" ? `${signed(scenario.amount * 12)}/yr` : signed(scenario.amount);
}

function describe(scenario: Scenario, thisMonth: string): string {
  const startsAt = monthName(addMonths(thisMonth, getStart(scenario, thisMonth)), "short");
  if (scenario.kind === "pay") return `${formatWholeMoney(scenario.gross)} a year from ${startsAt}`;
  if (scenario.kind === "shares") {
    const { count, holds } = scenario;
    return `${count.toLocaleString("en-US")} ${holds === "units" ? "RSUs" : holds}, sold ${startsAt}, after tax`;
  }
  if (scenario.kind === "grant") {
    const { shares, months } = scenario.vesting;
    return `${countShares(shares)} over ${describeMonths(months)} from ${startsAt}, after tax`;
  }
  if (scenario.kind === "cash") {
    const amount = signed(scenario.amount, formatMoney);
    return scenario.repeats === "monthly" ? `${amount}/mo from ${startsAt}` : `${amount} ${scenario.parts ? "in parts from" : "in"} ${startsAt}`;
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

/** What tax leaves of a raise or a sale. */
function Breakdown({
  scenario,
  thisMonth,
}: {
  scenario: PayScenario | SharesScenario | GrantScenario;
  thisMonth: string;
}) {
  const lines = getBreakdown(scenario);
  const { pay, isEstimated } = scenario;
  const expected = scenario.kind === "shares" ? getExpectedVests(scenario, thisMonth) : 0;
  const isOptions = scenario.kind === "shares" && scenario.holds === "options";
  return (
    <div className="py-3">
      <details className="group/tax">
        <summary className="flex h-8 cursor-pointer list-none items-center gap-1 rounded font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
          <span className="truncate">{nameOf(scenario)}: what tax leaves</span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/tax:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <dl className="mt-1 text-xs tabular-nums">
          {lines.map(({ label, amount }) => (
            <div key={label} className="flex h-8 items-center justify-between gap-4 border-t border-border first:border-0">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium">{amount < 0 ? `−${formatWholeMoney(-amount)}` : formatWholeMoney(amount)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          An estimate with {TAX_YEAR} rates for {REGIONS[pay.region].name}, on top of{" "}
          {isEstimated ? "about " : ""}
          {formatWholeMoney(pay.gross)} a year before tax.
          {scenario.kind === "grant" &&
            ` Taxed as pay in the year each part vests${pay.grants ? ", after the stock you already get" : ""}, at today’s price.`}
          {scenario.kind === "shares" &&
            " As if everything were sold in one month. Alternative minimum tax, which can apply to a large sale, isn’t included."}
          {scenario.kind === "shares" && scenario.counted &&
            ` The chart takes off the ${formatWholeMoney(scenario.counted.value)} your plan already counts for them.`}
          {expected >= 0.5 &&
            ` The chart takes off the ${formatWholeMoney(expected)} after tax that your salary’s own grant was going to bring.`}
          {isOptions &&
            ` Assumes the deduction for employee stock options, which most qualify for${pay.region === "QC" ? " (25% in Quebec)" : ""}.`}
        </p>
      </details>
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
