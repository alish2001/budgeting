import type { BudgetLineItem, BudgetPlan, DebtDetails } from "@/types/budget";
import { loanBalances, loanPayoff, type Loan } from "@/lib/loan";

export type DebtItem = BudgetLineItem & { debt: DebtDetails };

export function getDebts(plan: BudgetPlan): DebtItem[] {
  return plan.budgetItems
    .filter((item): item is DebtItem => item.debt !== undefined)
    .sort((a, b) => b.debt.balance - a.debt.balance);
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
  /** Payments no longer needed in a month because the debt is gone. */
  freedAt: (month: number) => number;
}

/** How the plan's debts shrink, in ordinary dollars. */
export function getDebtOutlook(plan: BudgetPlan, months: number): DebtOutlook {
  const owed = new Array<number>(months + 1).fill(0);
  const freed = new Array<number>(months + 1).fill(0);
  for (const item of getDebts(plan)) {
    const loan = toLoan(item);
    const balances = loanBalances(loan, months);
    const rate = loan.annualRate / 100 / 12;
    balances.forEach((balance, month) => {
      owed[month] += balance;
      if (month === 0) return;
      const due = balances[month - 1] * (1 + rate);
      freed[month] += Math.max(0, loan.payment - due);
    });
  }
  return { owedAt: (month) => owed[month] ?? 0, freedAt: (month) => freed[month] ?? 0 };
}
