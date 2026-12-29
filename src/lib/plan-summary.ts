import type { BudgetPlan } from "@/types/budget";
import {
  getSavingsTotal,
  getSubtreeItemTotal,
  getTopLevelCategories,
  getTotalIncome,
  getUnbudgetedAmount,
  isSavingsCategory,
} from "@/lib/budget-plan";
import { getPayrollSavings } from "@/lib/pay";
import { getMonthlySpending } from "@/lib/projection";
import type { Period } from "@/lib/url-state";
import { formatPercent, formatWholeMoney } from "@/lib/utils";

export interface PlanSummary {
  /** Everything that reaches you, RRSP contributions from pay included. */
  income: number;
  /** The part of income that lands in a bank account. */
  takeHome: number;
  spending: number;
  saving: number;
  leftover: number;
}

export function summarizePlan(plan: BudgetPlan, period: Period): PlanSummary {
  const multiplier = period === "year" ? 12 : 1;
  return {
    income: getTotalIncome(plan) * multiplier,
    takeHome: (getTotalIncome(plan) - getPayrollSavings(plan)) * multiplier,
    spending: getMonthlySpending(plan) * multiplier,
    saving: getSavingsTotal(plan) * multiplier,
    leftover: getUnbudgetedAmount(plan) * multiplier,
  };
}

/** The plan as a message you could text to a friend. */
export function describePlan(plan: BudgetPlan, period: Period): string {
  const { income, spending, saving, leftover } = summarizePlan(plan, period);
  const multiplier = period === "year" ? 12 : 1;
  const categories = getTopLevelCategories(plan)
    .filter((category) => !isSavingsCategory(plan, category.id))
    .map((category) => ({
      name: category.name,
      total: getSubtreeItemTotal(plan, category.id) * multiplier,
    }))
    .filter((category) => category.total > 0)
    .map(
      (category) =>
        `• ${category.name}: ${formatWholeMoney(category.total)}` +
        (income > 0 ? ` (${formatPercent((category.total / income) * 100)})` : ""),
    );
  return [
    `I spend ${formatWholeMoney(spending)} a ${period}.`,
    income > 0 ? `Income ${formatWholeMoney(income)}` : null,
    ...categories,
    saving > 0 ? `Saving ${formatWholeMoney(saving)}` : null,
    leftover >= 0
      ? `Left over ${formatWholeMoney(leftover)}`
      : `Over by ${formatWholeMoney(-leftover)}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}
