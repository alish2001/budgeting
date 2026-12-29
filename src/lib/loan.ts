/**
 * Loan maths, in ordinary (not inflation-adjusted) dollars. Interest is charged
 * monthly at a twelfth of the yearly rate.
 */

export interface Loan {
  balance: number;
  /** Yearly interest, in percent. */
  annualRate: number;
  /** Paid every month, or with `clearsIn`, set aside until then. */
  payment: number;
  /** Only the interest is paid each month, plus this much every so many months. */
  extra?: { amount: number; everyMonths: number };
  /** Paid off in one go this many months from now (at least 1), interest included. */
  clearsIn?: number;
}

export interface LoanMonth {
  /** Still owed at the end of the month. */
  balance: number;
  interest: number;
  /** What the month has to find: anything paid, and anything set aside for later. */
  cost: number;
  /** Set aside so far and not yet paid. */
  held: number;
}

/** Fractions of a cent are rounding, not debt. */
const toOwed = (balance: number) => (balance < 0.005 ? 0 : balance);

/** A loan month by month; index 0 is today. */
export function loanSchedule(loan: Loan, months: number): LoanMonth[] {
  const { payment, extra, clearsIn } = loan;
  const rate = loan.annualRate / 100 / 12;
  const schedule: LoanMonth[] = [{ balance: loan.balance, interest: 0, cost: 0, held: 0 }];
  for (let month = 1; month <= months; month += 1) {
    const { balance, held } = schedule[month - 1];
    const interest = balance * rate;
    const due = balance + interest;
    if (extra) {
      const chunk = Math.min(extra.amount, balance);
      const cost = interest + chunk / extra.everyMonths;
      const isPaid = month % extra.everyMonths === 0;
      schedule.push({
        balance: isPaid ? toOwed(balance - chunk) : balance,
        interest,
        cost,
        held: isPaid ? 0 : held + chunk / extra.everyMonths,
      });
    } else if (clearsIn !== undefined && month >= clearsIn) {
      schedule.push({ balance: 0, interest, cost: due - held, held: 0 });
    } else if (clearsIn !== undefined) {
      const aside = Math.min(payment, due - held);
      schedule.push({ balance: due, interest, cost: aside, held: held + aside });
    } else {
      schedule.push({ balance: toOwed(due - payment), interest, cost: Math.min(payment, due), held: 0 });
    }
  }
  return schedule;
}

/** What is still owed at the end of each month; index 0 is today. */
export function loanBalances(loan: Loan, months: number): number[] {
  return loanSchedule(loan, months).map(({ balance }) => balance);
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

/** When a loan is gone, or null if the payments don't get there within a century. */
export function loanPayoff(loan: Loan): Payoff | null {
  if (loan.balance <= 0) return { months: 0, interest: 0 };
  const { payment, extra, clearsIn } = loan;
  const isStuck = extra
    ? extra.amount <= 0
    : clearsIn === undefined && payment <= (loan.balance * loan.annualRate) / 100 / 12;
  if (isStuck) return null;
  const schedule = loanSchedule(loan, 1200);
  const months = schedule.findIndex(({ balance }) => balance === 0);
  if (months === -1) return null;
  const interest = schedule.slice(0, months + 1).reduce((sum, month) => sum + month.interest, 0);
  return { months, interest };
}
