import type {
  CashScenario, GrantScenario, PayDetails, PayScenario, PurchaseScenario, Scenario, ScenarioLoan, SharesHeld,
  SharesScenario, StockGrant,
} from "@/types/budget";
import { loanBalances, loanPayment } from "@/lib/loan";
import { isSameCompany, pickSalary } from "@/lib/lab-own";
import { getMonthlyPay, getTaxOnShares, getYearlyPay, getYearlyRrsp, type Salary } from "@/lib/pay";
import { projectNetWorth, type ProjectionInput } from "@/lib/projection";
import {
  formatSharePrice, getAddedPayouts, getPayouts, USUAL_VESTING, type Payout,
} from "@/lib/stock";
import { formatMoney, formatWholeMoney } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Months
// ---------------------------------------------------------------------------

/** "2027-06" for any day in June 2027, in local time. */
export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function addMonths(key: string, count: number): string {
  return toMonthKey(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + count, 1));
}

/** "June 2027", or "Jun 2027". */
export function monthName(key: string, month: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-US", { month, year: "numeric" }).format(
    new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1),
  );
}

const UNTITLED: Record<Scenario["kind"], string> = {
  cash: "Untitled change",
  pay: "Change in pay",
  shares: "Company stock",
  grant: "Stock grant",
  purchase: "Untitled purchase",
  home: "Untitled purchase",
};

export function nameOf(scenario: Scenario): string {
  const name = scenario.label.trim() || UNTITLED[scenario.kind];
  return scenario.kind === "shares" && scenario.price > 0 ? `${name} at ${formatPrice(scenario.price)}` : name;
}

/** "$50", or "$12.50". */
export function formatPrice(price: number): string {
  return Number.isInteger(price) ? formatWholeMoney(price) : formatMoney(price);
}

export function isPurchase(scenario: Scenario): scenario is PurchaseScenario {
  return scenario.kind === "purchase" || scenario.kind === "home";
}

/** Whole months from one "YYYY-MM" to another; negative when it's earlier. */
export function monthsBetween(from: string, to: string): number {
  const count = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
  return count(to) - count(from);
}

/**
 * The projected month a scenario first affects. Today's balance is a given, so
 * that is month 1 at the earliest. A date that has gone by means "now": it is
 * still only a what-if.
 */
export function getStart(scenario: Scenario, thisMonth: string): number {
  return Math.max(1, monthsBetween(thisMonth, scenario.startMonth));
}

// ---------------------------------------------------------------------------
// Loans
// ---------------------------------------------------------------------------

export interface LoanSummary {
  borrowed: number;
  /** The rate loan.ts expects: compounded monthly. */
  monthlyCompoundedRate: number;
  payment: number;
  /** All the interest paid by the time it's gone. */
  interest: number;
}

/** Fixed-rate mortgages in Canada compound twice a year, not monthly. */
export function fromSemiAnnualRate(annualRate: number): number {
  return ((1 + annualRate / 200) ** (1 / 6) - 1) * 1200;
}

export function summarizeLoan(
  { price, kind }: Pick<PurchaseScenario, "price" | "kind">,
  loan: ScenarioLoan,
): LoanSummary {
  const borrowed = Math.max(0, price - loan.downPayment);
  const monthlyCompoundedRate =
    kind === "home" ? fromSemiAnnualRate(loan.annualRate) : loan.annualRate;
  const payment = loanPayment(borrowed, monthlyCompoundedRate, loan.months);
  return {
    borrowed,
    monthlyCompoundedRate,
    payment,
    interest: Math.max(0, payment * loan.months - borrowed),
  };
}

export interface AmortizationYear {
  year: number;
  interest: number;
  principal: number;
  owed: number;
}

/** Where each year's payments go. The last year may be a short one. */
export function getAmortization(
  scenario: Pick<PurchaseScenario, "price" | "kind">,
  loan: ScenarioLoan,
): AmortizationYear[] {
  const { borrowed, monthlyCompoundedRate, payment } = summarizeLoan(scenario, loan);
  const balances = loanBalances(
    { balance: borrowed, annualRate: monthlyCompoundedRate, payment },
    loan.months,
  );
  const years: AmortizationYear[] = [];
  for (let from = 0; from < loan.months; from += 12) {
    const to = Math.min(from + 12, loan.months);
    const principal = balances[from] - balances[to];
    years.push({
      year: years.length + 1,
      principal,
      interest: Math.max(0, payment * (to - from) - principal),
      owed: balances[to],
    });
  }
  return years;
}

// ---------------------------------------------------------------------------
// Pay and company stock
// ---------------------------------------------------------------------------

export interface PayChange {
  /** All yearly, and negative for a pay cut. */
  gross: number;
  /** Tax, CPP and EI. */
  deductions: number;
  ownRrsp: number;
  employerRrsp: number;
  takeHome: number;
  monthlyTakeHome: number;
  /** Own and employer's. */
  monthlyRrsp: number;
}

export function getPayChange({ pay, gross }: Pick<PayScenario, "pay" | "gross">): PayChange {
  const next = { ...pay, gross };
  const rrspNow = getYearlyRrsp(pay);
  const rrspThen = getYearlyRrsp(next);
  const takeHome = getYearlyPay(next).takeHome - getYearlyPay(pay).takeHome;
  const ownRrsp = rrspThen.own - rrspNow.own;
  const monthNow = getMonthlyPay(pay);
  const monthThen = getMonthlyPay(next);
  return {
    gross: gross - pay.gross,
    deductions: gross - pay.gross - ownRrsp - takeHome,
    ownRrsp,
    employerRrsp: rrspThen.employer - rrspNow.employer,
    takeHome,
    monthlyTakeHome: monthThen.takeHome - monthNow.takeHome,
    monthlyRrsp: monthThen.ownRrsp + monthThen.employerRrsp - monthNow.ownRrsp - monthNow.employerRrsp,
  };
}

export interface SharesOutcome {
  /** What they sell for. */
  value: number;
  /** What it takes to use options. Shares were paid for before. */
  exercise: number;
  tax: number;
  /** What reaches you. */
  after: number;
}

export function getSharesOutcome({ holds, count, cost, price, pay }: SharesScenario): SharesOutcome {
  // Nobody uses an option that costs more than the share
  if (holds === "options" && price <= cost) return { value: 0, exercise: 0, tax: 0, after: 0 };
  const value = count * price;
  const exercise = holds === "options" ? count * cost : 0;
  const tax = getTaxOnShares(pay, holds, holds === "units" ? value : value - count * cost);
  return { value, exercise, tax, after: value - exercise - tax };
}

export interface GrantOutcome {
  /** What all of it is worth at today's price. */
  value: number;
  tax: number;
  after: number;
  /** What it adds, month by month. */
  payouts: Payout[];
}

/** A new grant, on top of the salary and the stock that already comes with it. */
export function getGrantOutcome({ id, label, startMonth, vesting, pay }: GrantScenario): GrantOutcome {
  const payouts = getAddedPayouts(pay, startMonth, { ...vesting, id, name: label, start: startMonth });
  const value = payouts.reduce((sum, payout) => sum + payout.value, 0);
  const after = payouts.reduce((sum, payout) => sum + payout.after, 0);
  return { value, tax: value - after, after, payouts };
}

/** The stock someone gets now, to go by when there's more. The latest, when there are several. */
export function getLatestGrant(pay: PayDetails): StockGrant | undefined {
  return (pay.grants ?? [])
    .filter(({ isPrivate, price }) => !isPrivate && price > 0)
    .reduce<StockGrant | undefined>((latest, grant) => (latest && latest.start >= grant.start ? latest : grant), undefined);
}

/** What the plan already expects from unvested stock that a what-if sells at another price. */
export function getExpectedVests({ holds, label, count, pay }: SharesScenario, thisMonth: string): number {
  if (holds !== "units" || !label.trim()) return 0;
  const ids = new Set((pay.grants ?? []).filter(({ name }) => isSameCompany(name, label)).map(({ id }) => id));
  const coming = getPayouts(pay, thisMonth).filter(({ grantId }) => ids.has(grantId));
  const shares = coming.reduce((sum, payout) => sum + payout.shares, 0);
  if (shares === 0) return 0;
  return coming.reduce((sum, { after }) => sum + after, 0) * Math.min(1, count / shares);
}

/** Pay and stock come down to money in or out, which is all a simulation or a link needs. */
export function toMoney(
  scenario: CashScenario | PayScenario | SharesScenario | GrantScenario,
  { thisMonth, annualInflation = 0 }: Pick<SimulationInput, "thisMonth" | "annualInflation">,
): CashScenario {
  if (scenario.kind === "cash") return scenario;
  const { id, startMonth, isOff, tint } = scenario;
  const base = { id, label: nameOf(scenario), startMonth, isOff, tint, kind: "cash" as const };
  if (scenario.kind === "pay") {
    const { monthlyTakeHome, monthlyRrsp } = getPayChange(scenario);
    return { ...base, amount: monthlyTakeHome, repeats: "monthly", ...(monthlyRrsp !== 0 && { intoRrsp: monthlyRrsp }) };
  }
  if (scenario.kind === "grant") {
    const { after: amount, payouts } = getGrantOutcome(scenario);
    const parts = payouts.map(({ month, after }) => ({
      after: monthsBetween(startMonth, month),
      share: amount === 0 ? 0 : after / amount,
    }));
    return { ...base, amount, repeats: "once", parts };
  }
  const { counted } = scenario;
  // What the plan already expects them to be worth by then
  const expected = counted
    ? counted.value *
      ((1 + counted.annualRate / 1200) / (1 + annualInflation / 100) ** (1 / 12)) ** getStart(scenario, thisMonth)
    : 0;
  const amount = getSharesOutcome(scenario).after - expected - getExpectedVests(scenario, thisMonth);
  return { ...base, amount, repeats: "once" };
}

export interface BreakdownLine {
  label: string;
  amount: number;
}

/** Where a raise or a sale goes, from the whole of it to what reaches you. */
export function getBreakdown(scenario: PayScenario | SharesScenario | GrantScenario): BreakdownLine[] {
  const lines = (all: BreakdownLine[]) => all.filter(({ amount }, index) => index === 0 || Math.abs(amount) >= 0.5);
  if (scenario.kind === "pay") {
    const { gross, deductions, ownRrsp, takeHome, employerRrsp } = getPayChange(scenario);
    return [
      ...lines([
        { label: gross < 0 ? "Less before tax" : "More before tax", amount: gross },
        { label: scenario.pay.region === "QC" ? "Tax, QPP, EI and QPIP" : "Tax, CPP and EI", amount: -deductions },
        { label: "Into your RRSP", amount: -ownRrsp },
      ]),
      { label: "Take-home a year", amount: takeHome },
      ...(Math.abs(employerRrsp) >= 0.5 ? [{ label: "Employer’s RRSP match, on top", amount: employerRrsp }] : []),
    ];
  }
  if (scenario.kind === "grant") {
    const { vesting } = scenario;
    const { value, tax, after } = getGrantOutcome(scenario);
    return [
      { label: `${vesting.shares.toLocaleString("en-US")} at ${formatSharePrice(vesting)}`, amount: value },
      { label: "Tax, as they vest", amount: -tax },
      { label: "Reaches you", amount: after },
    ];
  }
  const { value, exercise, tax, after } = getSharesOutcome(scenario);
  return [
    ...lines([
      { label: `${scenario.count.toLocaleString("en-US")} at ${formatPrice(scenario.price)}`, amount: value },
      { label: "To use the options", amount: -exercise },
      { label: "Tax", amount: -tax },
    ]),
    { label: "Reaches you", amount: after },
  ];
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

/** What a scenario does, month by month. Index 0 is today, so always 0. */
export interface Timeline {
  start: number;
  /** Paid (negative) or received once, in the first month. */
  once: number;
  /** Received in parts, on top of `once`, such as stock that vests. */
  parts: number[];
  /** Regular money in or out, as you'd see it in your account. */
  recurring: number[];
  /** The same in today's dollars. */
  realRecurring: number[];
  /** Resale value less what's owed on it, in today's dollars. */
  equity: number[];
  /** Saved each month where it can't be spent, in today's dollars. */
  lockedIn: number[];
}

/**
 * Prices are in today's dollars, like the rest of a projection. A loan and a
 * resale value are ordinary dollars from the day of the purchase on, so
 * inflation wears those down.
 */
export function getTimeline(
  scenario: Scenario,
  { thisMonth, months, annualInflation = 0 }: Pick<SimulationInput, "thisMonth" | "months" | "annualInflation">,
): Timeline {
  const start = getStart(scenario, thisMonth);
  const byMonth = (valueAt: (sinceStart: number) => number) =>
    Array.from({ length: months + 1 }, (_, month) => (month < start ? 0 : valueAt(month - start)));

  if (!isPurchase(scenario)) {
    const { amount, repeats, intoRrsp = 0, parts } = toMoney(scenario, { thisMonth, annualInflation });
    const isMonthly = repeats === "monthly";
    const recurring = byMonth(() => (isMonthly ? amount : 0));
    const isSplit = !isMonthly && parts !== undefined;
    return {
      start,
      once: isMonthly || isSplit ? 0 : amount,
      parts: byMonth((since) =>
        isSplit ? parts.reduce((sum, { after, share }) => (after === since ? sum + amount * share : sum), 0) : 0,
      ),
      recurring,
      realRecurring: recurring,
      equity: byMonth(() => 0),
      lockedIn: byMonth(() => intoRrsp),
    };
  }

  const { price, loan, yearlyValueChange } = scenario;
  const running = (scenario.monthlySavings ?? 0) - (scenario.monthlyCosts ?? 0);
  const summary = loan && summarizeLoan(scenario, loan);
  const balances = summary
    ? loanBalances(
        {
          balance: summary.borrowed,
          annualRate: summary.monthlyCompoundedRate,
          payment: summary.payment,
        },
        months,
      )
    : null;

  const inflated = (since: number) => (1 + annualInflation / 100) ** (since / 12);
  // The first payment is due a month after the money is borrowed.
  const paymentAt = (since: number) =>
    summary && since >= 1 && since <= loan.months ? summary.payment : 0;

  return {
    start,
    once: -(summary ? price - summary.borrowed : price),
    parts: byMonth(() => 0),
    recurring: byMonth((since) => running - paymentAt(since)),
    realRecurring: byMonth((since) => running - paymentAt(since) / inflated(since)),
    equity: byMonth((since) => {
      const value =
        yearlyValueChange === undefined ? 0 : price * (1 + yearlyValueChange / 100) ** (since / 12);
      return (value - (balances?.[since] ?? 0)) / inflated(since);
    }),
    lockedIn: byMonth(() => 0),
  };
}

export interface SimulationInput {
  scenarios: Scenario[];
  /** From `getNetWorthOutlook`, like everything else about the plan. */
  start: number;
  holdings?: ProjectionInput["holdings"];
  /** What the current plan adds each month. */
  monthly: number;
  /** The part of `monthly` that can't be spent, such as RRSP contributions. */
  lockedIn?: number;
  annualReturn: number;
  annualInflation?: number;
  months: number;
  thisMonth: string;
  /** What the plan's own debts do, from `getDebtProjection`. */
  extraIn?: ProjectionInput["extraIn"];
  owedAt?: ProjectionInput["owedAt"];
}

export interface Simulation {
  /** Net worth at the end of each month if nothing changes. */
  baseline: number[];
  /** The same with every scenario that is switched on. */
  values: number[];
  /** What a normal month gains or loses: the tightest one, if any get tighter. */
  monthlyChange: number;
  /** That month's gain or loss, by scenario id. */
  monthlyShares: Record<string, number>;
  /** One-off payments, added up. */
  upfront: number;
  loanPayments: number;
  interest: number;
  /** Growth, after inflation, missed by spending the money instead of leaving it where it was. */
  opportunityCost: number;
  /** What goes out over the whole projection, less anything that comes in. */
  spent: number;
  /** The first month that spends money you wouldn't have. */
  shortfall: { month: number; amount: number } | null;
}

type PlanInput = Omit<SimulationInput, "scenarios">;

/** Only money that could be spent: no RRSP, no home, and nothing taken off for debts. */
function toReachable({ holdings, lockedIn = 0, ...input }: PlanInput): PlanInput {
  return {
    ...input,
    holdings: holdings?.filter((holding) => holding.isReachable),
    monthly: input.monthly - lockedIn,
    owedAt: undefined,
  };
}

/** What you could spend some months from now, if nothing changes. */
export function getMoneyBy(month: number, input: PlanInput): number {
  return projectNetWorth({ ...toReachable(input), months: month })[month];
}

export function simulate(input: SimulationInput): Simulation {
  const { start, holdings, monthly, annualReturn, annualInflation, months } = input;
  const scenarios = input.scenarios.filter((scenario) => !scenario.isOff);
  const timelines = scenarios.map((scenario) => getTimeline(scenario, input));

  const recurringAt = (month: number) =>
    timelines.reduce((sum, timeline) => sum + timeline.recurring[month], 0);
  const cashAt = (month: number) =>
    timelines.reduce(
      (sum, timeline) => sum + (timeline.start === month ? timeline.once : 0) + timeline.parts[month],
      0,
    ) + timelines.reduce((sum, timeline) => sum + timeline.realRecurring[month], 0);
  const lockedInAt = (month: number) =>
    timelines.reduce((sum, timeline) => sum + timeline.lockedIn[month], 0);
  const owedAt = (month: number) =>
    -timelines.reduce((sum, timeline) => sum + timeline.equity[month], 0);

  const planExtra = input.extraIn ?? (() => 0);
  const planOwed = input.owedAt ?? (() => 0);
  const plan = { start, holdings, monthly, annualReturn, annualInflation, months, extraIn: planExtra };
  const extraIn = (month: number) => planExtra(month) + cashAt(month);
  const baseline = projectNetWorth({ ...plan, owedAt: planOwed });
  const values = projectNetWorth({
    ...plan,
    extraIn: (month) => extraIn(month) + lockedInAt(month),
    owedAt: (month) => planOwed(month) + owedAt(month),
  });
  // Without resale value or debts: what could actually be spent.
  const reachable = toReachable({ ...input, extraIn: planExtra });
  const cashNow = projectNetWorth(reachable);
  const cash = projectNetWorth({ ...reachable, extraIn });

  const projected = Array.from({ length: months }, (_, index) => index + 1);
  const spent = -projected.reduce((sum, month) => sum + cashAt(month), 0);
  const shortMonth = projected.find((month) => cash[month] < -0.005 && cashNow[month] >= 0);
  const lastStart = Math.min(months, Math.max(1, ...timelines.map((timeline) => timeline.start + 1)));

  const tightest = projected.reduce(
    (worst, month) => (recurringAt(month) < recurringAt(worst) ? month : worst),
    1,
  );
  const shownMonth = recurringAt(tightest) < 0 ? tightest : lastStart;

  const loans = scenarios.flatMap((scenario) =>
    isPurchase(scenario) && scenario.loan ? [summarizeLoan(scenario, scenario.loan)] : [],
  );
  const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);

  return {
    baseline,
    values,
    monthlyChange: recurringAt(shownMonth),
    monthlyShares: Object.fromEntries(
      scenarios.map((scenario, index) => [scenario.id, timelines[index].recurring[shownMonth]]),
    ),
    // Stock that ends up worth less than expected isn't something you pay
    upfront: -sum(
      timelines.map((timeline, index) => (scenarios[index].kind === "shares" ? 0 : Math.min(0, timeline.once))),
    ),
    loanPayments: sum(loans.map((loan) => loan.payment)),
    interest: sum(loans.map((loan) => loan.interest)),
    opportunityCost: cashNow[months] - cash[months] - spent,
    spent,
    shortfall: shortMonth ? { month: shortMonth, amount: -cash[shortMonth] } : null,
  };
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

/** What it takes to own it: the price, and what borrowing adds. */
export function getCost(scenario: PurchaseScenario): { total: number; interest: number } {
  const interest = scenario.loan ? summarizeLoan(scenario, scenario.loan).interest : 0;
  return { total: scenario.price + interest, interest };
}

/** Months until the money left over covers it. Null when nothing is left over. */
export function getMonthsToSave(amount: number, left: number): number | null {
  return left > 0 && amount > 0 ? Math.max(1, Math.ceil(amount / left - 1e-9)) : null;
}

/** Whose money it is: yours, someone else's in a shared simulation, or mine in a message. */
export type Voice = "you" | "they" | "I";

export const VOICES: Record<Voice, { have: string; would: string; bring: string; theirs: string; own: string }> = {
  you: { have: "you have", would: "you’d", bring: "you bring", theirs: "Yours", own: "your" },
  they: { have: "they have", would: "they’d", bring: "they bring", theirs: "Theirs", own: "their" },
  I: { have: "I have", would: "I’d", bring: "I bring", theirs: "Mine", own: "my" },
};

/** "About 4 months of what you have left over": a price in terms of your own month. */
export function describeInLeftover(amount: number, left: number, voice: Voice = "you"): string {
  if (amount <= 0 || left <= 0) return "";
  const { have } = VOICES[voice];
  const months = amount / left;
  if (months < 1) return `Less than ${have} left over in a month`;
  if (months < 23.5) {
    const rounded = Math.round(months);
    return `About ${rounded} ${rounded === 1 ? "month" : "months"} of what ${have} left over`;
  }
  const years = months / 12;
  return `About ${Number(years.toFixed(years < 10 ? 1 : 0))} years of what ${have} left over`;
}

/** Longer than this and saving up first isn't much of a suggestion. */
const LONGEST_WAIT = 60;

/** Setting aside less can take longer, up to this. */
const LONGEST_SAVING = 120;

export interface Wait {
  /** The purchase without waiting. */
  now: PurchaseScenario;
  /** What's missing if it's paid in full now. */
  shortBy: number;
}

/** The smallest share of what's left over worth offering, in percent. */
export function getSmallestShare(price: number, left: number): number {
  return Math.min(100, Math.max(10, Math.ceil(((price / left / LONGEST_SAVING) * 100) / 5 - 1e-9) * 5));
}

/** The same purchase, paid in full once enough of the money left over is set aside. */
export function saveUpFor(
  now: PurchaseScenario,
  left: number,
  thisMonth: string,
  share = 100,
): PurchaseScenario {
  const months = getMonthsToSave(now.price, (left * share) / 100) ?? 1;
  const { startMonth, loan } = now;
  return {
    ...now,
    loan: undefined,
    startMonth: addMonths(thisMonth, months),
    savingUp: { share, otherwise: { startMonth, ...(loan && { loan }) } },
  };
}

/** Undoes `saveUpFor`. */
export function buyNow({ savingUp, ...scenario }: PurchaseScenario): PurchaseScenario {
  return savingUp
    ? { ...scenario, loan: savingUp.otherwise.loan, startMonth: savingUp.otherwise.startMonth }
    : scenario;
}

/** A new price moves the day it's saved up for. A new day or a loan ends the saving. */
export function keepSavingUp(
  before: Scenario | undefined,
  after: Scenario,
  left: number,
  thisMonth: string,
): Scenario {
  if (!isPurchase(after) || !after.savingUp || !before || !isPurchase(before)) return after;
  if (after.loan || after.startMonth !== before.startMonth) return { ...after, savingUp: undefined };
  if (after.price === before.price || left <= 0) return after;
  return saveUpFor(buyNow(after), left, thisMonth, after.savingUp.share);
}

/**
 * Saving up first, when that beats buying now: it skips interest, or the money
 * wouldn't be there yet. Homes are left out, since few people save up for one.
 */
export function getWait(
  scenario: Scenario,
  left: number,
  input: Omit<SimulationInput, "scenarios">,
): Wait | null {
  if (scenario.kind !== "purchase") return null;
  const months = getMonthsToSave(scenario.price, left);
  if (months === null) return null;
  const now = buyNow(scenario);
  const shortBy = now.loan ? 0 : (simulate({ ...input, scenarios: [now] }).shortfall?.amount ?? 0);
  // Once chosen, both stay on offer
  if (scenario.savingUp) return { now, shortBy };
  if (months > LONGEST_WAIT || months <= getStart(now, input.thisMonth)) return null;
  return (now.loan ? getCost(now).interest > 0.5 : shortBy > 0) ? { now, shortBy } : null;
}

/** The one figure that matters most about what is switched on. */
export interface Answer {
  label: string;
  amount: number;
  detail: string;
  isShort: boolean;
}

export function getAnswer(
  scenarios: Scenario[],
  left: number,
  monthlyChange: number,
  voice: Voice = "you",
): Answer {
  const active = scenarios.filter((scenario) => !scenario.isOff);
  const bought = active.flatMap((scenario) => (scenario.kind === "purchase" ? [getCost(scenario)] : []));
  const once = active.reduce(
    (sum, scenario) =>
      scenario.kind === "cash" && scenario.repeats !== "monthly" ? sum + scenario.amount : sum,
    0,
  );
  const total = bought.reduce((sum, cost) => sum + cost.total, 0) - Math.min(0, once);
  if (total > 0) {
    const interest = bought.reduce((sum, cost) => sum + cost.interest, 0);
    const avoided = active.reduce(
      (sum, scenario) =>
        isPurchase(scenario) && scenario.savingUp ? sum + getCost(buyNow(scenario)).interest : sum,
      0,
    );
    return {
      label: "Total cost",
      amount: total,
      detail:
        interest > 0.5
          ? `${formatWholeMoney(interest)} more than buying outright`
          : avoided > 0.5
            ? `${formatWholeMoney(avoided)} less than financing it`
            : describeInLeftover(total, left, voice) || "Nothing added for interest",
      isShort: false,
    };
  }
  const would = VOICES[voice].would.replace(/^./, (first) => first.toUpperCase());
  const [only] = active;
  if (active.length === 1 && only.kind === "pay") {
    const { gross, takeHome, monthlyTakeHome } = getPayChange(only);
    const isMore = gross >= 0;
    return {
      label: `${isMore ? "More" : "Less"} in ${VOICES[voice].own} pocket each month`,
      amount: Math.abs(monthlyTakeHome),
      detail:
        Math.abs(gross) < 1
          ? "The same as now"
          : `${formatWholeMoney(Math.abs(takeHome))} a year after tax, from ${formatWholeMoney(Math.abs(gross))} ${isMore ? "more" : "less"} before it`,
      isShort: false,
    };
  }
  const stock = active.filter((scenario) => scenario.kind === "shares").map(getSharesOutcome);
  const isStockOnly = stock.length === active.length;
  const grants = active.filter((scenario) => scenario.kind === "grant").map(getGrantOutcome);
  const vested = grants.reduce((sum, { after }) => sum + after, 0);
  if (grants.length > 0 && grants.length === active.length) {
    const last = grants.flatMap(({ payouts }) => payouts.map(({ month }) => month)).sort().at(-1);
    return {
      label: `${would} get after tax`,
      amount: vested,
      detail: `${formatWholeMoney(grants.reduce((sum, { value }) => sum + value, 0))} before it${last ? `, vesting until ${monthName(last)}` : ""}`,
      isShort: false,
    };
  }
  const received = stock.reduce((sum, { after }) => sum + after, 0) + once + vested;
  if (stock.length > 0 && isStockOnly) {
    const value = stock.reduce((sum, outcome) => sum + outcome.value, 0);
    const tax = stock.reduce((sum, outcome) => sum + outcome.tax, 0);
    return {
      label: `${would} have after tax`,
      amount: received,
      detail:
        value > 0
          ? `Sold for ${formatWholeMoney(value)}, with about ${formatWholeMoney(tax)} in tax`
          : "At that price the options aren’t worth using",
      isShort: false,
    };
  }
  if (received > 0.5 && Math.abs(monthlyChange) < 0.5) {
    const isSplit = active.some((scenario) => scenario.kind === "grant" || (scenario.kind === "cash" && scenario.parts));
    const detail = isSplit ? "In parts, on top of a normal month" : "Once, on top of a normal month";
    return { label: `${would} get`, amount: received, detail, isShort: false };
  }
  const then = left + monthlyChange;
  const isShort = then < -0.5;
  return {
    label: `${would} ${isShort ? "be short" : "have left"} each month`,
    amount: Math.abs(then),
    detail:
      Math.abs(monthlyChange) < 0.5
        ? "The same as now"
        : `${formatWholeMoney(Math.abs(monthlyChange))} ${monthlyChange < 0 ? "less" : "more"} than now`,
    isShort,
  };
}

// ---------------------------------------------------------------------------
// Starting points
// ---------------------------------------------------------------------------

export type ScenarioTemplate = "purchase" | "car" | "home" | "pay" | "monthly" | "shares" | "grant";

/** Typical Canadian rates, December 2026. Only a starting point: all editable. */
const CAR_LOAN_RATE = 6.5;
const MORTGAGE_RATE = 5;

export const DEFAULT_LOAN: Omit<ScenarioLoan, "downPayment"> = { annualRate: 10, months: 12 };

const NO_SALARY: Salary = {
  label: "",
  pay: { country: "CA", region: "ON", gross: 0, ownRrspPercent: 0, employerRrspPercent: 0 },
};

/** Ready to edit. The ones with a price of 0 wait for theirs before they count. */
export function createScenario(
  template: ScenarioTemplate,
  {
    id,
    startMonth,
    income,
    rent,
    salary,
  }: { id: string; startMonth: string; income: number; rent: number; salary?: Salary },
): Scenario {
  const base = { id, startMonth };
  switch (template) {
    case "purchase":
      return { ...base, kind: "purchase", label: "", price: 0 };
    case "car":
      return {
        ...base,
        kind: "purchase",
        label: "New car",
        price: 35_000,
        loan: { downPayment: 5_000, annualRate: CAR_LOAN_RATE, months: 60 },
        yearlyValueChange: -15,
      };
    case "home":
      return {
        ...base,
        kind: "home",
        label: "New home",
        price: 700_000,
        loan: { downPayment: 140_000, annualRate: MORTGAGE_RATE, months: 300 },
        yearlyValueChange: 2,
        monthlyCosts: 900,
        ...(rent > 0 ? { monthlySavings: rent } : {}),
      };
    case "shares":
      return {
        ...base,
        kind: "shares",
        label: "",
        holds: "shares",
        count: 1_000,
        cost: 0,
        price: 50,
        ...pickSalary(salary ?? NO_SALARY),
      };
    case "grant": {
      const tied = pickSalary(salary ?? NO_SALARY);
      const { name, shares = 1_000, ...now } = getLatestGrant(tied.pay) ?? {};
      const { price = 40, currency = "CAD", rate, ...schedule } = { ...USUAL_VESTING, ...now };
      const { months, every, cliff } = schedule;
      return {
        ...base,
        kind: "grant",
        // Theirs already, so it isn't a suggestion
        label: name ? `${name.replace(/ refresher$/i, "")} refresher` : "",
        vesting: { shares, price, currency, ...(rate !== undefined && { rate }), months, every, cliff },
        ...tied,
      };
    }
    case "pay":
      if (salary && salary.pay.gross > 0) {
        return {
          ...base,
          kind: "pay",
          label: "Raise",
          gross: Math.round((salary.pay.gross * 1.1) / 100) * 100,
          ...pickSalary(salary),
        };
      }
      return {
        ...base,
        kind: "cash",
        label: "Pay cut",
        amount: -Math.round(income / 10 / 10) * 10,
        repeats: "monthly",
      };
    case "monthly":
      return { ...base, kind: "cash", label: "", amount: -0, repeats: "monthly" };
  }
}

/** The same, with the amount left for you to say. */
export function createBlankScenario(...args: Parameters<typeof createScenario>): Scenario {
  const scenario = createScenario(...args);
  if (scenario.kind === "cash") return { ...scenario, amount: 0 };
  if (scenario.kind === "pay") return { ...scenario, gross: 0 };
  if (scenario.kind === "shares") return { ...scenario, count: 0, price: 0 };
  if (scenario.kind === "grant") {
    const price = getLatestGrant(scenario.pay)?.price ?? 0;
    return { ...scenario, vesting: { ...scenario.vesting, shares: 0, price } };
  }
  const { loan } = scenario;
  return { ...scenario, price: 0, ...(loan && { loan: { ...loan, downPayment: 0 } }) };
}

const HOMES = /\b(home|house|townhouse|townhome|condo|cottage|cabin|duplex|bungalow)$/i;
const NOT_HOMES = /\b(dog|cat|bird|doll|play|tree|bounce|bouncy|green|mobile app)\s?house$/i;
const CARS = /\b(car|truck|suv|van|minivan|campervan|pickup|convertible|sedan|hatchback)$/i;
const NOT_CARS = /\b(toy|rc|remote control|model|moving|rental)\s(car|truck|van)$/i;

/** Knows a home or a car from its name, so it can ask about a mortgage or a car loan. */
export function guessTemplate(name: string): "home" | "car" | "purchase" {
  const said = name.trim().replace(/[.!?]+$/, "");
  if (HOMES.test(said) && !NOT_HOMES.test(said)) return "home";
  if (CARS.test(said) && !NOT_CARS.test(said)) return "car";
  return "purchase";
}

export function hasAmount(scenario: Scenario): boolean {
  switch (scenario.kind) {
    case "cash":
      return scenario.amount !== 0;
    case "pay":
      return scenario.gross > 0;
    case "shares":
      return scenario.count > 0 && scenario.price > 0;
    case "grant":
      return scenario.vesting.shares > 0 && scenario.vesting.price > 0;
    default:
      return scenario.price > 0;
  }
}

/** A salary's usual names follow which way it goes; a name of your own stays. */
export function withGross(scenario: PayScenario, gross: number): PayScenario {
  const isNamed = !/^(raise|pay cut)?$/i.test(scenario.label.trim());
  return { ...scenario, gross, label: isNamed ? scenario.label : gross < scenario.pay.gross ? "Pay cut" : "Raise" };
}

export const SHARES_HELD: readonly SharesHeld[] = ["shares", "options", "units"];

export const HOLDS: Record<SharesHeld, { label: string; cost: string | null }> = {
  shares: { label: "Shares", cost: "What did each one cost you?" },
  options: { label: "Options", cost: "What’s the exercise price?" },
  units: { label: "RSUs", cost: null },
};
