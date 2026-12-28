import type { BudgetPlan } from "@/types/budget";
import {
  getSavingsTotal,
  getTotalIncome,
  getUnbudgetedAmount,
} from "@/lib/budget-plan";

export const DEFAULT_ANNUAL_RETURN = 5;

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

export interface ProjectionInput {
  start: number;
  monthly: number;
  annualReturn: number;
  months: number;
  /** Added on top of `monthly` in a given month (1 is the first). */
  extraIn?: (month: number) => number;
  /** Still owed at the end of a month, taken off what you have. */
  owedAt?: (month: number) => number;
}

/** Net worth at the end of each month; index 0 is today. */
export function projectNetWorth({
  start,
  monthly,
  annualReturn,
  months,
  extraIn,
  owedAt,
}: ProjectionInput): number[] {
  const rate = annualReturn / 100 / 12;
  const owned = [start];
  for (let month = 1; month <= months; month += 1) {
    owned.push(owned[month - 1] * (1 + rate) + monthly + (extraIn?.(month) ?? 0));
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
