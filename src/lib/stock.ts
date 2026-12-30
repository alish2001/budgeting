import type { BudgetPlan, PayDetails, StockGrant, Vesting } from "@/types/budget";
import { addMonths, formatPrice, monthName, monthsBetween, toMonthKey } from "@/lib/lab";
import { getTaxOnShares } from "@/lib/pay";
import { formatWholeMoney } from "@/lib/utils";

/** About the Bank of Canada's rate on December 24, 2026 (1.4339). Only a starting point. */
export const USUAL_USD_RATE = 1.43;

/** The most common schedule: a quarter after a year, then every three months. */
export const USUAL_VESTING: Pick<Vesting, "months" | "every" | "cliff"> = { months: 48, every: 3, cliff: 12 };

export const VEST_EVERY = [
  { value: 1, label: "Monthly" },
  { value: 3, label: "Quarterly" },
  { value: 6, label: "Twice a year" },
  { value: 12, label: "Yearly" },
];

export interface Vest {
  /** "YYYY-MM" */
  month: string;
  shares: number;
}

/** Everything a grant ever pays out. Whole shares, with the rounding made up for at the end. */
export function getSchedule({ shares, months, every, cliff, start }: Vesting & { start: string }): Vest[] {
  const vests: Vest[] = [];
  let given = 0;
  let since = cliff > 0 ? Math.min(cliff, months) : Math.min(every, months);
  for (;;) {
    const earned = since >= months ? shares : Math.floor((shares * since) / months + 1e-9);
    if (earned > given) vests.push({ month: addMonths(start, since), shares: earned - given });
    given = earned;
    if (since >= months) return vests;
    since = Math.min(since + every, months);
  }
}

/** One share in Canadian dollars. */
export function getPriceInCad({ price, currency, rate = USUAL_USD_RATE }: Pick<Vesting, "price" | "currency" | "rate">): number {
  return currency === "USD" ? price * rate : price;
}

export interface Payout extends Vest {
  grantId: string;
  /** In Canadian dollars, at today's price. */
  value: number;
  /** What tax leaves of it. */
  after: number;
}

/**
 * What stock still has to come, after tax, at today's price. Everything that vests in
 * a calendar year is taxed together on top of the salary, even what came before today,
 * and each vest bears its share.
 */
export function getPayouts(pay: PayDetails, thisMonth: string, extra: StockGrant[] = []): Payout[] {
  const all = [...(pay.grants ?? []), ...extra]
    .filter(({ isPrivate }) => !isPrivate)
    .flatMap((grant) =>
      getSchedule(grant).map((vest) => ({ ...vest, grantId: grant.id, value: vest.shares * getPriceInCad(grant) })),
    );
  const byYear = new Map<string, number>();
  for (const { month, value } of all) byYear.set(month.slice(0, 4), (byYear.get(month.slice(0, 4)) ?? 0) + value);
  const kept = new Map(
    [...byYear].map(([year, value]) => [year, value > 0 ? 1 - getTaxOnShares(pay, "units", value) / value : 1]),
  );
  return all
    // Today's balance is a given, so this month's have arrived
    .filter(({ month }) => month > thisMonth)
    .map((vest) => ({ ...vest, after: vest.value * kept.get(vest.month.slice(0, 4))! }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** What one more grant leaves after tax, month by month: the rest may be taxed more because of it. */
export function getAddedPayouts(pay: PayDetails, thisMonth: string, grant: StockGrant): Payout[] {
  const before = new Map<string, number>();
  for (const { month, after } of getPayouts(pay, thisMonth)) before.set(month, (before.get(month) ?? 0) + after);
  const payouts = getPayouts(pay, thisMonth, [grant]);
  const change = new Map<string, number>();
  for (const { month, after } of payouts) change.set(month, (change.get(month) ?? 0) + after);
  const added: Payout[] = [];
  for (const [month, after] of change) {
    const own = payouts.filter((payout) => payout.grantId === grant.id && payout.month === month);
    const difference = after - (before.get(month) ?? 0);
    if (own.length === 0 && Math.abs(difference) < 0.005) continue;
    added.push({
      month,
      grantId: grant.id,
      shares: own.reduce((sum, { shares }) => sum + shares, 0),
      value: own.reduce((sum, { value }) => sum + value, 0),
      after: difference,
    });
  }
  return added;
}

/** The plan's stock as money coming in, for a projection: month 1 is the next one. */
export function getStockIn(plan: BudgetPlan, thisMonth = toMonthKey(new Date())): [month: number, amount: number][] {
  const byMonth = new Map<number, number>();
  for (const { pay } of plan.incomeItems) {
    if (!pay?.grants) continue;
    for (const { month, after } of getPayouts(pay, thisMonth)) {
      const at = monthsBetween(thisMonth, month);
      byMonth.set(at, (byMonth.get(at) ?? 0) + after);
    }
  }
  return [...byMonth].sort(([a], [b]) => a - b);
}

/** Months in a few words: "4 years", "18 months". */
export function describeMonths(months: number): string {
  if (months % 12 !== 0) return `${months} ${months === 1 ? "month" : "months"}`;
  return `${months / 12} ${months === 12 ? "year" : "years"}`;
}

/** "Quarterly over 4 years, after a 1 year cliff". */
export function describeVesting({ months, every, cliff }: Pick<Vesting, "months" | "every" | "cliff">): string {
  const often = VEST_EVERY.find(({ value }) => value === every)?.label ?? `Every ${describeMonths(every)}`;
  const wait = cliff >= months ? null : cliff > 0 ? `, after a ${describeMonths(cliff).replace(/s$/, "")} cliff` : "";
  return wait === null ? `All at once after ${describeMonths(months)}` : `${often} over ${describeMonths(months)}${wait}`;
}

/** "$120" or "US$120". */
export function formatSharePrice({ price, currency }: Pick<Vesting, "price" | "currency">): string {
  return `${currency === "USD" ? "US" : ""}${formatPrice(price)}`;
}

export function countShares(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "share" : "shares"}`;
}

/** What's still to come: "100 shares in March 2027, about $6,200 after tax". */
export function describeNext(pay: PayDetails, grant: StockGrant, thisMonth: string): string {
  const coming = getSchedule(grant).filter(({ month }) => month > thisMonth);
  const [next] = coming;
  if (!next) return "Everything has vested.";
  const when = `Next: ${countShares(next.shares)} in ${monthName(next.month)}`;
  if (grant.isPrivate) return `${when}.`;
  const payout = getPayouts(pay, thisMonth).find(({ grantId, month }) => grantId === grant.id && month === next.month);
  return payout && payout.value > 0 ? `${when}, about ${formatWholeMoney(payout.after)} after tax.` : `${when}.`;
}

/** After tax, over the next 12 months. */
export function getStockThisYear(pay: PayDetails, thisMonth: string): number {
  const until = addMonths(thisMonth, 12);
  return getPayouts(pay, thisMonth).reduce((sum, { month, after }) => (month <= until ? sum + after : sum), 0);
}

/** A grant in the words of whoever asks for it, such as the assistant. */
export interface StockAsk {
  shares?: number;
  price?: number;
  usd?: boolean;
  /** Months until the last ones vest. */
  over?: number;
  every?: number;
  cliff?: number;
}

/** Fills in what wasn't said from an earlier grant, or from the most common schedule. */
export function toVesting({ shares, price, usd, over, every, cliff }: StockAsk, usual?: Vesting): Vesting {
  const currency = usd === undefined ? (usual?.currency ?? "CAD") : usd ? "USD" : "CAD";
  const months = over ?? usual?.months ?? USUAL_VESTING.months;
  return {
    shares: shares ?? usual?.shares ?? 0,
    price: price ?? usual?.price ?? 0,
    currency,
    ...(currency === "USD" && { rate: usual?.rate ?? USUAL_USD_RATE }),
    months,
    every: Math.min(months, every ?? usual?.every ?? USUAL_VESTING.every),
    // A schedule that was spelled out without a cliff has none
    cliff: Math.min(months, cliff ?? (every === undefined && over === undefined ? (usual?.cliff ?? USUAL_VESTING.cliff) : 0)),
  };
}

/** "1,600 shares at US$120, quarterly over 4 years, after a 1 year cliff". */
export function describeGrant(vesting: Vesting): string {
  const price = vesting.price > 0 ? ` at ${formatSharePrice(vesting)}` : "";
  return `${countShares(vesting.shares)}${price}, ${describeVesting(vesting).replace(/^./, (first) => first.toLowerCase())}`;
}
