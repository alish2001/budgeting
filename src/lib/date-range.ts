import { localToday } from "@/lib/bank-csv";

export type RangeKind = "month" | "recent" | "year" | "custom" | "all";

/** A stretch of days, both ends included. */
export interface DateRange {
  kind: RangeKind;
  /** How it's written in the address: 2026-12, 3m, 2026, 2026-10-05..2026-11-20 or all. */
  code: string;
  /** YYYY-MM-DD */
  since: string;
  until: string;
}

const RECENT_MONTHS = 3;
export const RECENT = `${RECENT_MONTHS}m`;
export const ALL = "all";

const MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
/** Months to read from the account at once. Anything longer reads everything. */
const MOST_MONTHS = 36;

const isDay = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return /^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

function shiftDay(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
}

const firstDay = (month: string) => `${month}-01`;
const lastDay = (month: string) => shiftDay(firstDay(shiftMonth(month, 1)), -1);
const monthOf = (day: string) => day.slice(0, 7);

/** Reads what the address says. Null when it makes no sense. */
export function readRange(code: string | null, today = localToday()): DateRange | null {
  if (!code) return null;
  if (code === ALL) return { kind: "all", code, since: "2000-01-01", until: "2099-12-31" };
  if (code === RECENT) {
    return { kind: "recent", code, since: firstDay(shiftMonth(monthOf(today), 1 - RECENT_MONTHS)), until: lastDay(monthOf(today)) };
  }
  if (MONTH.test(code)) return { kind: "month", code, since: firstDay(code), until: lastDay(code) };
  if (/^20\d{2}$/.test(code)) return { kind: "year", code, since: `${code}-01-01`, until: `${code}-12-31` };
  const [since, until, ...rest] = code.split("..");
  if (rest.length > 0 || !until || !isDay(since) || !isDay(until) || since > until) return null;
  return { kind: "custom", code, since, until };
}

export const thisMonth = (today = localToday()): DateRange => readRange(monthOf(today), today)!;

const coversMonths = ({ since, until }: DateRange) => since.endsWith("-01") && until === lastDay(monthOf(until));
const countMonths = ({ since, until }: DateRange) => {
  const [a, b] = [since, until].map((day) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)));
  return b - a + 1;
};

/** From one day to another, in the shortest way to say it. */
export function rangeBetween(since: string, until: string, today = localToday()): DateRange | null {
  const range = readRange(`${since}..${until}`, today);
  if (!range || !coversMonths(range)) return range;
  const shorter = [monthOf(since), since.slice(0, 4), RECENT].map((code) => readRange(code, today)!);
  return shorter.find((other) => other.since === since && other.until === until) ?? range;
}

/** The same length, right before or after. Null when there's nothing to step to. */
export function stepRange(range: DateRange, by: 1 | -1, today = localToday()): DateRange | null {
  if (range.kind === "all") return null;
  let next: DateRange | null;
  if (coversMonths(range)) {
    const months = countMonths(range) * by;
    next = rangeBetween(firstDay(shiftMonth(monthOf(range.since), months)), lastDay(shiftMonth(monthOf(range.until), months)), today);
  } else {
    const days = (Date.parse(range.until) - Date.parse(range.since)) / 86_400_000 + 1;
    next = rangeBetween(shiftDay(range.since, days * by), shiftDay(range.until, days * by), today);
  }
  return next && next.since <= today ? next : null;
}

export const isInRange = (day: string, { since, until }: DateRange): boolean => day >= since && day <= until;

function format(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** "December 2026", "Last 3 months", "2026", "Oct 5 to Nov 20, 2026" or "All time". */
export function describeRange(range: DateRange): string {
  const { kind, code, since, until } = range;
  if (kind === "all") return "All time";
  if (kind === "recent") return `Last ${RECENT_MONTHS} months`;
  if (kind === "year") return code;
  if (kind === "month") return format(since, { month: "long", year: "numeric" });
  const isSameYear = since.slice(0, 4) === until.slice(0, 4);
  const day = coversMonths(range) ? {} : ({ day: "numeric" } as const);
  if (since === until) return format(since, { month: "short", day: "numeric", year: "numeric" });
  return `${format(since, { month: "short", ...day, ...(!isSameYear && { year: "numeric" }) })} to ${format(until, { month: "short", ...day, year: "numeric" })}`;
}

// ---------------------------------------------------------------------------
// What to read from the account
// ---------------------------------------------------------------------------

/**
 * What the account is asked for: a month, the first and last of several (2026-10..2026-12), or
 * "all". The server reads whole months, so that whatever was read once is there for any range.
 */
export type MonthScope = string;

export function getScope(range: DateRange): MonthScope {
  const [first, last] = [monthOf(range.since), monthOf(range.until)];
  if (range.kind === "all" || countMonths(range) > MOST_MONTHS) return ALL;
  return first === last ? first : `${first}..${last}`;
}

/** First and last month, both included. Null when it isn't a scope of months. */
export function readScope(scope: string): { first: string; last: string } | null {
  const [first, last = first, ...rest] = scope.split("..");
  return rest.length === 0 && MONTH.test(first) && MONTH.test(last) && first <= last ? { first, last } : null;
}

/** Every month of a scope, or "all" by itself. */
export function getMonths(scope: MonthScope): string[] {
  const ends = readScope(scope);
  if (!ends) return [scope];
  const months = [];
  for (let month = ends.first; month <= ends.last; month = shiftMonth(month, 1)) months.push(month);
  return months;
}

/** The part of a scope that isn't here yet, or null when all of it is. */
export function getMissing(scope: MonthScope, loaded: ReadonlySet<string>): MonthScope | null {
  if (loaded.has(ALL)) return null;
  const missing = getMonths(scope).filter((month) => !loaded.has(month));
  if (missing.length === 0) return null;
  const [first, last] = [missing[0], missing[missing.length - 1]];
  return first === last ? first : `${first}..${last}`;
}
