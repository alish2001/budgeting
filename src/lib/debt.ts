import type { BudgetLineItem, BudgetPlan, DebtDetails } from "@/types/budget";
import { getCategoriesInTreeOrder, isSavingsCategory } from "@/lib/budget-plan";
import { getMonthlyContribution, type ProjectionInput } from "@/lib/projection";
import { loanBalances, loanPayoff, type Loan } from "@/lib/loan";

export type DebtItem = BudgetLineItem & { debt: DebtDetails };

export function getDebts(plan: BudgetPlan): DebtItem[] {
  return plan.budgetItems
    .filter((item): item is DebtItem => item.debt !== undefined)
    .sort((a, b) => b.debt.balance - a.debt.balance);
}

const LOOKS_LIKE_DEBT = /debt|loan|credit/i;

/** Where a new payment most likely belongs, or null in a plan without categories. */
export function getDebtCategoryId(plan: BudgetPlan): string | null {
  const categories = getCategoriesInTreeOrder(plan).map(({ category }) => category);
  const spending = categories.filter((category) => !isSavingsCategory(plan, category.id));
  const chosen =
    spending.find((category) => LOOKS_LIKE_DEBT.test(category.name)) ?? spending[0] ?? categories[0];
  return chosen?.id ?? null;
}

export function toLoan({ amount, debt }: Pick<DebtItem, "amount" | "debt">): Loan {
  return { ...debt, payment: amount };
}

export function getTotalOwed(plan: BudgetPlan): number {
  return getDebts(plan).reduce((sum, item) => sum + item.debt.balance, 0);
}

/** Months until the last debt is gone, or null if one of them never will be. */
export function monthsToDebtFree(plan: BudgetPlan): number | null {
  let longest = 0;
  for (const item of getDebts(plan)) {
    const payoff = loanPayoff(toLoan(item));
    if (!payoff) return null;
    longest = Math.max(longest, payoff.months);
  }
  return longest;
}

export interface DebtOutlook {
  /** Total still owed at the end of a month; 0 is today. */
  owedAt: (month: number) => number;
  /**
   * What a month's payments cost less than they do today: all of it once a debt
   * is gone, and a little before then, because prices rise and payments don't.
   */
  freedAt: (month: number) => number;
}

/** How the plan's debts shrink, in today's dollars. */
export function getDebtOutlook(
  plan: BudgetPlan,
  months: number,
  annualInflation = 0,
): DebtOutlook {
  return getLoansOutlook(getDebts(plan).map(toLoan), months, annualInflation);
}

function getLoansOutlook(loans: Loan[], months: number, annualInflation: number): DebtOutlook {
  const owed = new Array<number>(months + 1).fill(0);
  const freed = new Array<number>(months + 1).fill(0);
  for (const loan of loans) {
    const balances = loanBalances(loan, months);
    const rate = loan.annualRate / 100 / 12;
    balances.forEach((balance, month) => {
      const prices = (1 + annualInflation / 100) ** (month / 12);
      owed[month] += balance / prices;
      if (month === 0) return;
      const paid = Math.min(loan.payment, balances[month - 1] * (1 + rate));
      freed[month] += loan.payment - paid / prices;
    });
  }
  return { owedAt: (month) => owed[month] ?? 0, freedAt: (month) => freed[month] ?? 0 };
}

/** The two changes the plan's debts make to a projection of its net worth. */
export function getDebtProjection(
  plan: BudgetPlan,
  months: number,
  annualInflation = 0,
): Required<Pick<ProjectionInput, "owedAt" | "extraIn">> {
  return projectLoans(getDebts(plan).map(toLoan), {
    months,
    annualInflation,
    unplanned: getMonthlyContribution(plan).unplanned,
    keepsUnplanned: plan.settings.keepUnplanned !== false,
  });
}

/** The same without the plan, which a shared simulation leaves out. */
export function projectLoans(
  loans: Loan[],
  {
    months,
    annualInflation,
    unplanned,
    keepsUnplanned,
  }: { months: number; annualInflation: number; unplanned: number; keepsUnplanned: boolean },
): Required<Pick<ProjectionInput, "owedAt" | "extraIn">> {
  const { owedAt, freedAt } = getLoansOutlook(loans, months, annualInflation);
  // A finished payment is money left over, so it's kept only if the rest is.
  // It always makes up for overspending first.
  const extraIn = (month: number) =>
    keepsUnplanned
      ? freedAt(month)
      : Math.min(0, unplanned + freedAt(month)) - Math.min(0, unplanned);
  return { owedAt, extraIn };
}
