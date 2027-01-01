import type { LoanEvent, PastLoan } from "@/backend/past";
import { addMonthsTo, loanBalancesSince, regularPayment, type Known, type LoanTerms } from "@/lib/loan-history";
import { parseAmount } from "@/lib/money-input";

export type EventKind = LoanEvent["kind"];

/** Everything as typed, so half a number is fine until it's saved. */
export interface LoanDraft {
  isLine: boolean;
  down: string;
  borrowed: string;
  rate: string;
  howLong: string;
  payment: string;
  perYear: PastLoan["perYear"];
  events: { id: number; kind: EventKind; on: string; amount: string }[];
}

export const EMPTY_LOAN: LoanDraft = { isLine: false, down: "", borrowed: "", rate: "", howLong: "", payment: "", perYear: 12, events: [] };

let count = 0;
export const nextId = () => (count += 1);

/** "4", "4 years" and "48 months" are the same. Nobody borrows for more than 40 years, so 48 alone is months. */
export function parseMonths(text: string): number | null {
  const [, digits, unit = ""] = /^\s*(\d+(?:\.\d+)?)\s*(m|mo|mos|months?|y|yrs?|years?)?\s*$/i.exec(text) ?? [];
  if (!digits) return null;
  const months = Math.round(/^m/i.test(unit) || (!unit && Number(digits) > 40) ? Number(digits) : Number(digits) * 12);
  return months >= 1 && months <= 600 ? months : null;
}

export const parsePercent = (text: string): number | null => {
  const value = Number(text.replace(/[%\s]/g, "").replace(",", "."));
  return value >= 0 && value < 100 ? value : null;
};

const show = (value: number | null) => (value === null || value === 0 ? "" : String(Math.round(value * 100) / 100));

export const toDraft = (loan: PastLoan): LoanDraft => ({
  isLine: loan.isLine, down: show(loan.down), borrowed: show(loan.principal), rate: loan.annualRate ? String(loan.annualRate) : "",
  howLong: loan.months === null ? "" : loan.months % 12 === 0 ? `${loan.months / 12} years` : `${loan.months} months`,
  payment: show(loan.payment), perYear: loan.perYear,
  events: loan.events.map((event) => ({ id: nextId(), kind: event.kind, on: event.on, amount: "amount" in event ? String(event.amount) : "" })),
});

/** What was borrowed, when only the price and what was put down were typed. */
export function guessBorrowed(draft: LoanDraft, price: number | null): number | null {
  if (!price) return null;
  const left = price - (parseAmount(draft.down) ?? 0);
  return left > 0 ? Math.round(left * 100) / 100 : null;
}

/** The loan, or what's missing, in words for the person. */
export function readDraft(draft: LoanDraft, { price, startedOn, today }: { price: number | null; startedOn: string; today: string }): PastLoan | string {
  const { isLine, perYear } = draft;
  const principal = draft.borrowed.trim() ? parseAmount(draft.borrowed) : guessBorrowed(draft, price);
  const annualRate = parsePercent(draft.rate);
  const months = draft.howLong.trim() ? parseMonths(draft.howLong) : null;
  const payment = draft.payment.trim() ? parseAmount(draft.payment) : null;
  if (!principal) return "Fill in how much was borrowed.";
  if (annualRate === null) return "The interest should be a percentage, such as 6.99.";
  if (!isLine && draft.howLong.trim() && months === null) return "Say how long the loan was for, such as 4 years or 48 months.";
  if (!isLine && !months && !payment) return "Fill in how long the loan was for, or what you paid each time.";
  const events: LoanEvent[] = [];
  for (const { kind, on, amount } of draft.events) {
    if (!on || on < startedOn || on > today) return "Everything that happened to the loan needs a date between its start and today.";
    if (kind === "payoff") {
      events.push({ kind, on });
      continue;
    }
    const value = kind === "rate" ? parsePercent(amount) : parseAmount(amount);
    if (value === null || !amount.trim()) return "Something that happened to the loan has no amount yet.";
    events.push({ kind, on, amount: value });
  }
  return {
    isLine, principal, down: draft.down.trim() ? parseAmount(draft.down) : null, annualRate,
    months: isLine ? null : months, payment: isLine ? null : payment, perYear, events,
  };
}

export interface LoanStory {
  /** What was paid each time to begin with. */
  payment: number;
  /** How it would have gone without anything else happening. */
  planned: Known[];
  actual: Known[];
  /** The day nothing was left, if there was one. */
  endedOn: string | null;
  plannedEnd: string | null;
}

/** The same sums the database's rows come from, while it's being typed. */
export function tellStory(loan: PastLoan, startedOn: string, compoundsPerYear: number, today: string): LoanStory {
  const { principal, annualRate, months, perYear, events, isLine } = loan;
  const payment = isLine ? 0 : (loan.payment ?? regularPayment({ principal, annualRate, compoundsPerYear, perYear, months: months! }));
  const ordered = [...events].sort((a, b) => a.on.localeCompare(b.on));
  const base: LoanTerms = {
    principal, startedOn, compoundsPerYear, months,
    payments: [{ startsOn: startedOn, amount: payment, perYear }], rates: [{ startsOn: startedOn, annualRate }],
  };
  const actual = loanBalancesSince({
    ...base,
    payments: [...base.payments, ...ordered.flatMap((event) => (event.kind === "payment" ? [{ startsOn: event.on, amount: event.amount, perYear }] : []))],
    rates: [...base.rates, ...ordered.flatMap((event) => (event.kind === "rate" ? [{ startsOn: event.on, annualRate: event.amount }] : []))],
    extras: ordered.flatMap((event): NonNullable<LoanTerms["extras"]> =>
      event.kind === "payoff" ? [{ on: event.on, amount: null }]
        : event.kind === "extra" ? [{ on: event.on, amount: event.amount }]
        : event.kind === "borrowed" ? [{ on: event.on, amount: -event.amount }] : []),
  }, ordered.flatMap((event) => (event.kind === "owed" ? [{ on: event.on, value: event.amount }] : [])), today);
  // Payments that never get there would go on forever.
  const planned = isLine ? [] : loanBalancesSince(base, [], addMonthsTo(startedOn, months ?? 480));
  const end = (history: Known[]) => (history.at(-1)?.value === 0 ? history.at(-1)!.on : null);
  return { payment, planned, actual, endedOn: end(actual), plannedEnd: end(planned) };
}
