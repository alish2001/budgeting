import { BILLS, LEDGER, MONTHS, SAMPLE_TODAY, daysIn, sum, type Purchase } from "@/lib/play/ledger";

/** No budget anywhere: this month next to how the last ones went. */

const EVERYDAY = LEDGER.filter(({ shop }) => !BILLS.has(shop.part));
const PAST = MONTHS.filter((month) => month !== SAMPLE_TODAY.month);
export const DAYS = daysIn(SAMPLE_TODAY.month);

function runningTotal(purchases: Purchase[]): number[] {
  const byDay = new Array<number>(DAYS + 1).fill(0);
  for (const { day, amount } of purchases) byDay[Math.min(day, DAYS)] += amount;
  let total = 0;
  return byDay.map((amount) => (total += amount));
}

const past = PAST.map((month) => runningTotal(EVERYDAY.filter((purchase) => purchase.month === month)));

const at = (values: number[], share: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const exact = share * (sorted.length - 1);
  const low = Math.floor(exact);
  return sorted[low] + ((sorted[low + 1] ?? sorted[low]) - sorted[low]) * (exact - low);
};

const byDay = (share: number) => Array.from({ length: DAYS + 1 }, (_, day) => at(past.map((month) => month[day]), share));

/** Most months land in here: the quietest and the busiest are left out. */
export const NORMAL = { low: byDay(0.1), middle: byDay(0.5), high: byDay(0.9) };

export const THIS_MONTH = runningTotal(EVERYDAY.filter(({ month }) => month === SAMPLE_TODAY.month)).slice(0, SAMPLE_TODAY.day + 1);

export function getForecast(lessEatingOut = 0): number[] {
  const today = SAMPLE_TODAY.day;
  const ahead = NORMAL.middle.slice(today).map((value) => value - NORMAL.middle[today]);
  return ahead.map((more, index) => THIS_MONTH[today] + Math.max(0, more - (lessEatingOut * index) / DAYS));
}

const eatingOut = (months: string[]) =>
  sum(EVERYDAY.filter(({ shop, month }) => shop.part === "Eating out" && months.includes(month))) / months.length;

/** Before it crept up, and the last two full months. */
export const EATING_OUT = {
  before: eatingOut(PAST.slice(0, 8)),
  now: eatingOut(PAST.slice(-2)),
  byMonth: PAST.map((month) => ({ month, amount: eatingOut([month]) })),
};

export const isNormal = (total: number, day: number) => total >= NORMAL.low[day] && total <= NORMAL.high[day];
