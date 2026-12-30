import type { BudgetLineItem, BudgetPlan, DebtDetails, Repayment } from "@/types/budget";
import { getCategoriesInTreeOrder, isSavingsCategory, isTransferCategory } from "@/lib/budget-plan";
import { getMonthlyContribution, type ProjectionInput } from "@/lib/projection";
import { addMonths, monthName, monthsBetween, toMonthKey } from "@/lib/lab";
import { loanPayoff, loanSchedule, type Loan } from "@/lib/loan";

export type DebtItem = BudgetLineItem & { debt: DebtDetails };

export function getDebts(plan: BudgetPlan): DebtItem[] {
  return plan.budgetItems
    .filter((item): item is DebtItem => item.debt !== undefined)
    .sort((a, b) => b.debt.balance - a.debt.balance);
}

/** A debt as `loan.ts` sees it, from this month on. */
export function toLoan(
  { amount, debt }: Pick<DebtItem, "amount" | "debt">,
  thisMonth = toMonthKey(new Date()),
): Loan {
  const { balance, annualRate, repayment } = debt;
  const loan = { balance, annualRate, payment: amount };
  switch (repayment?.kind) {
    case undefined:
      return loan;
    case "statement":
      // Cleared before any interest. The amount is new spending, so it never frees up.
      return { balance, annualRate: 0, payment: 0, clearsIn: 1 };
    case "interest":
      return { ...loan, extra: { amount: repayment.extra, everyMonths: repayment.everyMonths } };
    case "once":
      return { ...loan, clearsIn: Math.max(1, monthsBetween(thisMonth, repayment.month)) };
  }
}

/** What a debt that pays interest and extras takes out of a normal month. */
export function getInterestPlusExtra(
  { balance, annualRate }: Pick<DebtDetails, "balance" | "annualRate">,
  { extra, everyMonths }: Extract<Repayment, { kind: "interest" }>,
): number {
  const monthly = (balance * annualRate) / 100 / 12 + Math.min(extra, balance) / everyMonths;
  return Math.round(monthly * 100) / 100;
}

/** Nothing says how it will be paid, such as a balance that was only imported. */
export function needsRepayment({ amount, debt }: Pick<DebtItem, "amount" | "debt">): boolean {
  return debt.balance > 0 && amount === 0 && !debt.repayment;
}

/** The line under a debt: its rate, then when and how it gets paid. */
export function describeDebt(
  item: Pick<DebtItem, "amount" | "debt">,
  thisMonth?: string,
): { text: string; isProblem: boolean } {
  const { annualRate, repayment } = item.debt;
  const { text, isProblem = false } = describeRepayment(item, thisMonth);
  const hasRate = annualRate > 0 && repayment?.kind !== "statement";
  return { text: hasRate ? `${annualRate}% · ${text}` : text, isProblem };
}

function describeRepayment(
  item: Pick<DebtItem, "amount" | "debt">,
  thisMonth = toMonthKey(new Date()),
): { text: string; isProblem?: boolean } {
  const { balance, repayment } = item.debt;
  if (needsRepayment(item)) return { text: "Choose how you’ll pay it" };
  if (repayment?.kind === "statement") {
    return { text: repayment.isAssumed ? "Assumed paid in full" : "Paid in full every statement" };
  }
  if (balance === 0) return { text: "Nothing owed" };
  if (repayment?.kind === "once") {
    const month = monthName(repayment.month);
    return { text: repayment.month < thisMonth ? `Was due ${month}` : `All at once in ${month}` };
  }
  if (repayment?.kind === "interest" && repayment.extra === 0) {
    return { text: item.debt.annualRate > 0 ? "Interest only for now" : "No payments for now" };
  }
  const payoff = loanPayoff(toLoan(item, thisMonth));
  if (payoff) return { text: `Paid off ${monthName(addMonths(thisMonth, payoff.months))}` };
  return repayment
    ? { text: "Takes more than 100 years", isProblem: true }
    : { text: "Payment doesn’t cover the interest", isProblem: true };
}

/** The usual way to repay something with this name, to start the form from. */
export function guessRepayment(name: string): Repayment["kind"] | "monthly" {
  if (/\b(line of credit|s?loc|heloc)\b/i.test(name)) return "interest";
  if (/\b(card|visa|master\s?card|amex|american express)\b/i.test(name)) return "statement";
  return "monthly";
}

/** A debt's name, and the categories its payment would fit in. */
const PAYMENT_FITS: [debt: RegExp, category: RegExp][] = [
  [/./, /debt|loan|credit/i],
  [/mortgage|condo|house|\bhome\b/i, /hous|\bhome\b|\brent\b|mortgage/i],
  [/\bcar\b|\bauto\b|truck|vehicle/i, /\bcar\b|\bauto|transport|vehicle/i],
  [/./, /\bneeds?\b|essential|\bbills?\b/i],
];

/** Where a debt's payment probably belongs. Null when nothing fits: a mortgage isn't Food. */
export function suggestDebtCategory(plan: BudgetPlan, name: string): string | null {
  const spending = getCategoriesInTreeOrder(plan)
    .map(({ category }) => category)
    .filter((category) => !isSavingsCategory(plan, category.id) && !isTransferCategory(plan, category.id));
  for (const [debt, fits] of PAYMENT_FITS) {
    const match = debt.test(name || " ") && spending.find((category) => fits.test(category.name));
    if (match) return match.id;
  }
  return null;
}

export function getTotalOwed(plan: BudgetPlan): number {
  return getDebts(plan).reduce((sum, item) => sum + item.debt.balance, 0);
}

/**
 * Months until the last debt is gone, or null if one of them never will be.
 * A card paid in full every statement isn't something to get out of.
 */
export function monthsToDebtFree(plan: BudgetPlan): number | null {
  let longest = 0;
  for (const item of getDebts(plan)) {
    if (item.debt.repayment?.kind === "statement") continue;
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
   * Negative when a debt is paid off with more than the plan sets aside for it.
   */
  freedAt: (month: number) => number;
  /** Set aside for a later payment that month; negative when it's used. */
  heldAt: (month: number) => number;
}

/** How the plan's debts shrink, in today's dollars. */
export function getDebtOutlook(
  plan: BudgetPlan,
  months: number,
  annualInflation = 0,
): DebtOutlook {
  return getLoansOutlook(getDebts(plan).map((item) => toLoan(item)), months, annualInflation);
}

function getLoansOutlook(loans: Loan[], months: number, annualInflation: number): DebtOutlook {
  const owed = new Array<number>(months + 1).fill(0);
  const freed = new Array<number>(months + 1).fill(0);
  const held = new Array<number>(months + 1).fill(0);
  for (const loan of loans) {
    const schedule = loanSchedule(loan, months);
    schedule.forEach((now, month) => {
      const prices = (1 + annualInflation / 100) ** (month / 12);
      owed[month] += now.balance / prices;
      if (month === 0) return;
      freed[month] += loan.payment - now.cost / prices;
      held[month] += (now.held - schedule[month - 1].held) / prices;
    });
  }
  return {
    owedAt: (month) => owed[month] ?? 0,
    freedAt: (month) => freed[month] ?? 0,
    heldAt: (month) => held[month] ?? 0,
  };
}

/** The two changes the plan's debts make to a projection of its net worth. */
export function getDebtProjection(
  plan: BudgetPlan,
  months: number,
  annualInflation = 0,
): Required<Pick<ProjectionInput, "owedAt" | "extraIn">> {
  return projectLoans(getDebts(plan).map((item) => toLoan(item)), {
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
  const { owedAt, freedAt, heldAt } = getLoansOutlook(loans, months, annualInflation);
  // A finished payment is money left over, so it's kept only if the rest is.
  // It always makes up for overspending first. Money set aside for a debt is kept
  // either way.
  const extraIn = (month: number) =>
    heldAt(month) +
    (keepsUnplanned
      ? freedAt(month)
      : Math.min(0, unplanned + freedAt(month)) - Math.min(0, unplanned));
  return { owedAt, extraIn };
}
