/**
 * What a loan stood at on each day something happened to it, in ordinary dollars. It's a
 * function in pieces: between two events the balance only grows by its interest, so the
 * events are all there is to keep. `loan.ts` looks ahead by months; this looks back by days.
 */

export interface Known {
  on: string;
  value: number;
}

const DAY = 86_400_000;
export const toTime = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const toDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The same day some months later, or the last day of a shorter month. */
export function addMonthsTo(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return toDay(Date.UTC(year, month - 1 + months, Math.min(date, lastDay)));
}

export interface LoanTerms {
  principal: number;
  startedOn: string;
  /** 2 for Canadian mortgages. */
  compoundsPerYear: number;
  /** How long it was meant to take. The last payment then clears what rounding left over. */
  months?: number | null;
  /** Oldest first. The first one counts from the start; a renewal adds another. */
  payments: { startsOn: string; amount: number; perYear: number }[];
  /** Yearly, in percent, oldest first. The first one counts from the start. */
  rates: { startsOn: string; annualRate: number }[];
  /** On top of the payments. Below zero is more borrowed; null pays off all that's left. */
  extras?: { on: string; amount: number | null }[];
}

const countPayments = (months: number, perYear: number) => Math.max(1, Math.round((months * perYear) / 12));

/** What to pay each time to be done in this many months, rounded up so the last payment is the smaller one. */
export function regularPayment(
  { principal, annualRate, compoundsPerYear, perYear, months }:
  { principal: number; annualRate: number; compoundsPerYear: number; perYear: number; months: number },
): number {
  const count = countPayments(months, perYear);
  const rate = (1 + annualRate / 100 / compoundsPerYear) ** (compoundsPerYear / perYear) - 1;
  const exact = rate === 0 ? principal / count : (principal * rate) / (1 - (1 + rate) ** -count);
  return Math.ceil(exact * 100 - 1e-6) / 100;
}

/**
 * The balance after every payment and everything else that happened, one a day at most.
 * Where a real balance is known it carries on from that instead of its own answer.
 */
export function loanBalancesSince(terms: LoanTerms, recorded: Known[], until: string): Known[] {
  const { startedOn, payments, compoundsPerYear, rates, months, extras = [] } = terms;
  // Of one day, what a statement says comes last: it already counts the rest.
  const events = [
    ...rates.slice(1).map(({ startsOn }) => ({ on: startsOn, rank: 0, apply: (owed: number) => owed, isShown: false })),
    ...extras.map(({ on, amount }) => ({ on, rank: 1, apply: (owed: number) => (amount === null ? 0 : owed - amount), isShown: true })),
    ...recorded.map(({ on, value }) => ({ on, rank: 2, apply: () => value, isShown: true })),
  ].filter(({ on }) => on >= startedOn && on <= until).sort((a, b) => a.on.localeCompare(b.on) || a.rank - b.rank);

  const result: Known[] = [{ on: startedOn, value: terms.principal }];
  let balance = terms.principal;
  let now = startedOn;
  let next = 0;
  const write = (on: string) => {
    balance = Math.max(0, balance);
    const value = Math.round(balance * 100) / 100;
    if (value === 0) balance = 0;
    if (result.at(-1)!.on === on) result.pop();
    result.push({ on, value });
  };

  let paying = payments[0] ?? { startsOn: startedOn, amount: 0, perYear: 12 };
  // Paydays are counted from here: the start, or the last time how often changed.
  let anchor = startedOn;
  let count = 0;
  let made = 0;
  let last = startedOn;
  while (balance > 0 || next < events.length) {
    count += 1;
    const due = payday(anchor, paying.perYear, count);
    let on = due;
    const period = toTime(due) - toTime(last);
    const { perYear } = paying;
    /** Interest from `now` to a day in this period, at the rate that held until then. */
    const accrue = (to: string) => {
      const rate = rates.findLast(({ startsOn }) => startsOn <= now) ?? rates[0];
      const share = (toTime(to) - toTime(now)) / period;
      balance *= (1 + (rate?.annualRate ?? 0) / 100 / compoundsPerYear) ** ((compoundsPerYear * share) / perYear);
      now = to;
    };
    const latest = payments.findLast(({ startsOn }) => startsOn <= on);
    if (latest && latest !== paying) {
      if (latest.perYear !== perYear && latest.startsOn > last) {
        // The new schedule starts with a payment that day.
        on = latest.startsOn;
        anchor = on;
        count = 0;
      }
      paying = latest;
    }
    for (; next < events.length && events[next].on < on; next += 1) {
      const event = events[next];
      accrue(event.on);
      balance = event.apply(balance);
      if (event.isShown) write(event.on);
    }
    if (on > until) break;
    accrue(on);
    last = on;
    made += 1;
    if (balance === 0) continue;
    balance -= paying.amount;
    if (months && made >= countPayments(months, perYear) && balance < paying.amount) balance = 0;
    write(on);
  }
  return result;
}

function payday(startedOn: string, perYear: number, count: number): string {
  if (perYear === 26 || perYear === 52) return toDay(toTime(startedOn) + count * (364 / perYear) * DAY);
  if (perYear === 24) {
    const day = addMonthsTo(startedOn, Math.floor(count / 2));
    return count % 2 === 0 ? day : toDay(toTime(day) + 15 * DAY);
  }
  return addMonthsTo(startedOn, count * (12 / perYear));
}
