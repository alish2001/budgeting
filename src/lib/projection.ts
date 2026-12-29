import type { BudgetPlan } from "@/types/budget";
import {
  getSavingsTotal,
  getTotalIncome,
  getUnbudgetedAmount,
} from "@/lib/budget-plan";

export const DEFAULT_ANNUAL_RETURN = 5;
/** Long-term rate in FP Canada's 2026 Projection Assumption Guidelines. */
export const DEFAULT_ANNUAL_INFLATION = 2.1;
/** Highest rate the assumptions accept, for returns and inflation alike. */
export const MAX_ANNUAL_RATE = 30;

export interface MonthlyContribution {
  /** Money in categories that count as savings. */
  saved: number;
  /** Income without a job yet. Negative when the plan overspends. */
  unplanned: number;
  /** What net worth actually grows by each month, before returns. */
  total: number;
}

/**
 * What a plan adds to net worth each month. Savings stay yours, so they count.
 * Unplanned money counts only if you assume it gets kept, but an overspend
 * always counts against you.
 */
export function getMonthlyContribution(plan: BudgetPlan): MonthlyContribution {
  const saved = getSavingsTotal(plan);
  const unplanned = getUnbudgetedAmount(plan);
  const keepsUnplanned = plan.settings.keepUnplanned !== false;
  return {
    saved,
    unplanned,
    total: saved + (keepsUnplanned ? unplanned : Math.min(0, unplanned)),
  };
}

/** Something owned that grows at its own pace, apart from the main balance. */
export interface Holding {
  value: number;
  /** Before inflation, compounded monthly like `annualReturn`. */
  annualRate: number;
  /** Whether it can pay for things. An RRSP or a home can't. */
  isReachable: boolean;
}

export interface ProjectionInput {
  /** Money you can get at that earns `annualReturn`. */
  start: number;
  /** Everything else you own. */
  holdings?: Holding[];
  monthly: number;
  /** Before inflation. */
  annualReturn: number;
  /** How fast prices rise each year. Leave out to ignore inflation. */
  annualInflation?: number;
  months: number;
  /** Added on top of `monthly` in a given month (1 is the first), in today's dollars. */
  extraIn?: (month: number) => number;
  /** Still owed at the end of a month, in today's dollars. Taken off what you have. */
  owedAt?: (month: number) => number;
}

/**
 * Net worth at the end of each month, in today's dollars; index 0 is today.
 * `monthly`, `extraIn` and `owedAt` are in today's dollars too, so the amount put
 * in is assumed to rise with inflation. Convert anything fixed in ordinary
 * dollars, such as a loan, first. Targets in today's dollars compare directly.
 *
 * Money put in goes to the main balance. A month that takes money out uses
 * whatever you can reach that earns the least first, such as cash.
 */
export function projectNetWorth({
  start,
  holdings = [],
  monthly,
  annualReturn,
  annualInflation = 0,
  months,
  extraIn,
  owedAt,
}: ProjectionInput): number[] {
  const monthlyInflation = (1 + annualInflation / 100) ** (1 / 12);
  const toPot = (value: number, annualRate: number) => ({
    value,
    annualRate,
    growth: (1 + annualRate / 100 / 12) / monthlyInflation,
  });
  const main = toPot(start, annualReturn);
  const pots = [main];
  const reachable = [main];
  for (const { value, annualRate, isReachable } of holdings) {
    const pot = toPot(value, annualRate);
    pots.push(pot);
    if (isReachable) reachable.push(pot);
  }
  reachable.sort((a, b) => a.annualRate - b.annualRate);

  const total = () => pots.reduce((sum, pot) => sum + pot.value, 0);
  const owned = [total()];
  for (let month = 1; month <= months; month += 1) {
    for (const pot of pots) pot.value *= pot.growth;
    const change = monthly + (extraIn?.(month) ?? 0);
    let needed = Math.max(0, -change);
    for (const pot of reachable) {
      const taken = Math.min(needed, Math.max(0, pot.value));
      pot.value -= taken;
      needed -= taken;
    }
    // Whatever nothing could cover leaves the main balance in the red.
    main.value += Math.max(0, change) - needed;
    owned.push(total());
  }
  return owedAt ? owned.map((value, month) => value - owedAt(month)) : owned;
}

/** First month a balance is reached, or null within the search window. */
export function monthsToReach(
  target: number,
  input: Omit<ProjectionInput, "months">,
  limit = 720,
): number | null {
  const values = projectNetWorth({ ...input, months: limit });
  const month = values.findIndex((value) => value >= target);
  return month === -1 ? null : month;
}

/** Monthly cost of living: everything planned that isn't savings. */
export function getMonthlySpending(plan: BudgetPlan): number {
  return getTotalIncome(plan) - getUnbudgetedAmount(plan) - getSavingsTotal(plan);
}

export function formatDuration(months: number): string {
  if (months <= 0) return "Already there";
  if (months < 12) return `${months} month${months === 1 ? "" : "s"}`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const yearsLabel = `${years} year${years === 1 ? "" : "s"}`;
  return rest === 0 ? yearsLabel : `${yearsLabel}, ${rest} mo`;
}
