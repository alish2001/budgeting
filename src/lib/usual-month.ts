import { localToday } from "@/lib/bank-csv";

/** This month next to how the last ones went: no budget, just what's usual. */
export interface UsualMonth {
  /** YYYY-MM */
  month: string;
  today: number;
  days: number;
  /** Spent by the end of each day, from day 0. Most months land between low and high. */
  low: number[];
  middle: number[];
  high: number[];
  /** Up to today. */
  sofar: number[];
  /** Full months it learned from. */
  learnedFrom: number;
}

/** Fewer than this and there's no telling what's usual. */
const FEWEST_MONTHS = 3;
const MOST_MONTHS = 12;

interface Spent {
  date: string;
  amount: number;
}

/** `share` of the values are below this one. */
function getQuantile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const exact = share * (sorted.length - 1);
  const below = Math.floor(exact);
  return sorted[below] + ((sorted[below + 1] ?? sorted[below]) - sorted[below]) * (exact - below);
}

const daysIn = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();

/** `since` is the first day anything at all is known about, so the month it starts in doesn't look quiet. */
export function getUsualMonth(purchases: Spent[], since: string, today = localToday()): UsualMonth | null {
  const month = today.slice(0, 7);
  const days = daysIn(month);
  const byMonth = new Map<string, number[]>();
  for (const { date, amount } of purchases) {
    const key = date.slice(0, 7);
    const byDay = byMonth.get(key) ?? new Array<number>(days + 1).fill(0);
    byDay[Math.min(days, Number(date.slice(8, 10)))] += amount;
    byMonth.set(key, byDay);
  }
  const addUp = (byDay: number[] = new Array<number>(days + 1).fill(0)) => {
    let total = 0;
    return byDay.map((amount) => Math.round((total += amount) * 100) / 100);
  };

  // Counting back from last month, quiet months included
  const past: number[][] = [];
  let [year, number] = month.split("-").map(Number);
  while (past.length < MOST_MONTHS) {
    number -= 1;
    if (number === 0) [year, number] = [year - 1, 12];
    const key = `${year}-${String(number).padStart(2, "0")}`;
    if (since > `${key}-03`) break;
    past.push(addUp(byMonth.get(key)));
  }
  if (past.length < FEWEST_MONTHS) return null;

  const at = (share: number) => Array.from({ length: days + 1 }, (_, day) => getQuantile(past.map((line) => line[day]), share));
  const day = Number(today.slice(8, 10));
  return {
    month, today: day, days, learnedFrom: past.length,
    low: at(0.1), middle: at(0.5), high: at(0.9),
    sofar: addUp(byMonth.get(month)).slice(0, day + 1),
  };
}
