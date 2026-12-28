/**
 * Loan maths, in ordinary (not inflation-adjusted) dollars. Interest is charged
 * monthly at a twelfth of the yearly rate.
 */

export interface Loan {
  balance: number;
  /** Yearly interest, in percent. */
  annualRate: number;
  /** Paid every month. */
  payment: number;
}

/** What is still owed at the end of each month; index 0 is today. */
export function loanBalances({ balance, annualRate, payment }: Loan, months: number): number[] {
  const rate = annualRate / 100 / 12;
  const balances = [balance];
  for (let month = 1; month <= months; month += 1) {
    const next = balances[month - 1] * (1 + rate) - payment;
    // Fractions of a cent are rounding, not debt.
    balances.push(next < 0.005 ? 0 : next);
  }
  return balances;
}

/** The payment that clears a loan in exactly this many months. */
export function loanPayment(balance: number, annualRate: number, months: number): number {
  const rate = annualRate / 100 / 12;
  if (rate === 0) return balance / months;
  return (balance * rate) / (1 - (1 + rate) ** -months);
}

export interface Payoff {
  months: number;
  /** Total interest paid along the way. */
  interest: number;
}

/** When a loan is gone, or null if the payment doesn't get there within a century. */
export function loanPayoff(loan: Loan): Payoff | null {
  if (loan.balance <= 0) return { months: 0, interest: 0 };
  const rate = loan.annualRate / 100 / 12;
  if (loan.payment <= loan.balance * rate) return null;
  let balance = loan.balance;
  let interest = 0;
  for (let month = 1; month <= 1200; month += 1) {
    const charged = balance * rate;
    interest += charged;
    balance += charged - loan.payment;
    if (balance < 0.005) return { months: month, interest };
  }
  return null;
}
