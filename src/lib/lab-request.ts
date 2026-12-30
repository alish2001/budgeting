import type { BudgetPlan, Scenario, SharesHeld } from "@/types/budget";
import { createId, getTotalIncome, isSavingsCategory } from "@/lib/budget-plan";
import { addMonths, createBlankScenario, formatPrice, HOLDS, isPurchase, withGross, type ScenarioTemplate } from "@/lib/lab";
import { avoidTints, getStartTint, tintOf } from "@/lib/lab-colors";
import { findCounted, getLabOwn, getMainSalary } from "@/lib/lab-own";
import { describeGrant, toVesting, type StockAsk } from "@/lib/stock";
import { formatWholeMoney } from "@/lib/utils";

export const LAB_REQUEST_KINDS = [
  "purchase", "car", "home", "monthly change", "one-off", "raise", "new salary", "company stock", "stock grant",
] as const;

/** A what-if in the words of whoever asks for it, such as the assistant. */
export interface LabAsk {
  name: string;
  kind: (typeof LAB_REQUEST_KINDS)[number];
  /** A price, a change in money, a raise in percent, a yearly salary, or what a share is worth. */
  amount: number;
  /** "YYYY-MM". Next month when left out or gone by. */
  month?: string;
  loan?: { down: number; interest?: number; months: number };
  monthlyCosts?: number;
  monthlySavings?: number;
  shares?: { count: number; cost?: number; holds?: SharesHeld };
  /** For a stock grant. Its price is the amount. */
  stock?: StockAsk;
}

const TEMPLATES: Record<LabAsk["kind"], ScenarioTemplate> = {
  purchase: "purchase",
  car: "car",
  home: "home",
  "monthly change": "monthly",
  "one-off": "monthly",
  raise: "pay",
  "new salary": "pay",
  "company stock": "shares",
  "stock grant": "grant",
};

/** The scenario someone asked for, on their own plan. Says what's missing if it can't be made. */
export function toScenario(
  ask: LabAsk,
  plan: BudgetPlan,
  thisMonth: string,
): { template: ScenarioTemplate; scenario: Scenario } | { problem: string } {
  const { name, kind, amount, loan, monthlyCosts, monthlySavings, shares, stock } = ask;
  if (amount === 0) return { problem: "That needs a price or an amount." };
  const template = TEMPLATES[kind];
  const own = getLabOwn(plan);
  const rent = plan.budgetItems.find(({ label, categoryId }) => /\b(rent|mortgage)\b/i.test(label) && !isSavingsCategory(plan, categoryId))?.amount ?? 0;
  const base = createBlankScenario(template, {
    id: createId(),
    startMonth: ask.month && ask.month > thisMonth ? ask.month : addMonths(thisMonth, 1),
    income: getTotalIncome(plan),
    rent,
    salary: getMainSalary(own, template),
  });
  const blank = { ...base, label: name, tint: avoidTints(getStartTint(2), (plan.scenarios ?? []).map(tintOf)) };

  if (template === "pay") {
    if (blank.kind !== "pay") return { problem: "There is no income in the plan to raise. Ask what they make, or use a monthly change." };
    const gross = kind === "raise" ? Math.round(blank.pay.gross * (1 + amount / 100)) : amount;
    if (gross <= 0) return { problem: "A new salary has to be above zero." };
    return { template, scenario: withGross(blank, gross) };
  }
  if (blank.kind === "shares") {
    if (amount < 0) return { problem: "A share price can’t be negative." };
    if (!shares) return { problem: "Company stock needs shares: how many there are, and what each cost. Ask the person." };
    const { count, cost = 0, holds = "shares" } = shares;
    if (count <= 0) return { problem: "That needs a number of shares." };
    return { template, scenario: { ...blank, price: amount, count, cost, holds, counted: findCounted(name, own) } };
  }
  if (blank.kind === "grant") {
    if (amount < 0) return { problem: "A share price can’t be negative." };
    if (!stock?.shares) return { problem: "A grant needs stock with a number of shares. Ask the person, or divide what it’s worth by the share price." };
    return { template, scenario: { ...blank, vesting: toVesting({ ...stock, price: amount }, blank.vesting) } };
  }
  if (blank.kind === "cash") {
    return { template, scenario: { ...blank, amount, repeats: kind === "one-off" ? "once" : "monthly" } };
  }
  if (!isPurchase(blank)) return { problem: "Lab can’t play that through." };

  const price = Math.abs(amount);
  const usual = blank.loan;
  const asked = loan ?? (kind === "home" ? { down: price * 0.2, months: usual!.months, interest: undefined } : undefined);
  const scenario: Scenario = {
    ...blank,
    price,
    loan: asked && { downPayment: Math.min(price, asked.down), annualRate: asked.interest ?? usual?.annualRate ?? 10, months: asked.months },
    ...(monthlyCosts !== undefined && { monthlyCosts }),
    ...(monthlySavings !== undefined && { monthlySavings }),
  };
  if (!scenario.loan) delete scenario.loan;
  return { template, scenario };
}

/** One in the Lab, in as few words as say it all. */
export function describeForAssistant(scenario: Scenario): string {
  const round = (amount: number) => formatWholeMoney(amount);
  switch (scenario.kind) {
    case "pay":
      return `new salary ${round(scenario.gross)} a year before tax, now ${scenario.isEstimated ? "about " : ""}${round(scenario.pay.gross)}`;
    case "shares":
      return `${scenario.count} ${HOLDS[scenario.holds].label} reaching ${formatPrice(scenario.price)}, cost ${formatPrice(scenario.cost)} each`;
    case "grant":
      return `${describeGrant(scenario.vesting)}, starting ${scenario.startMonth}`;
    default:
      return "";
  }
}
