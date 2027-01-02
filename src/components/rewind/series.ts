import type { HoldingRow, HoldingSeries, WorthPoint } from "@/backend/queries";

/** What a value that only says when it changed stood at. */
function standing<Value>(changes: [step: number, value: Value][], step: number): Value | undefined {
  let low = 0;
  let high = changes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (changes[middle][0] <= step) low = middle + 1;
    else high = middle;
  }
  return changes[low - 1]?.[1];
}

/** Everything held at one step, the most valuable first. */
export function holdingsAt(holdings: HoldingSeries[], step: number): HoldingRow[] {
  return holdings.flatMap(({ from, values, units, prices, estimates, ...about }) => {
    const value = values[step - from];
    if (value === null || value === undefined) return [];
    return [{
      ...about, value, units: standing(units, step) ?? 0, price: standing(prices, step) ?? null, isEstimate: standing(estimates, step) === 1,
    }];
  }).sort((a, b) => b.value - a.value || a.account.localeCompare(b.account) || a.asset.localeCompare(b.asset));
}

/**
 * The first step that has everything of that day in it, or the last one there is. Steps can
 * be days apart, and the end of June shouldn't turn into July.
 */
export function stepOf(days: string[], day: string): number {
  const at = days.findIndex((on) => on >= day);
  if (at === -1) return Math.max(0, days.length - 1);
  const month = day.slice(0, 7);
  return at > 0 && !days[at].startsWith(month) && days[at - 1].startsWith(month) ? at - 1 : at;
}

/** Net worth at every step, and what it's made of. */
export function toPoints(days: string[], holdings: HoldingSeries[]): WorthPoint[] {
  const points = days.map((on): WorthPoint => ({ on, total: 0, groups: {} }));
  for (const { from, values, group } of holdings) {
    values.forEach((value, index) => {
      if (value === null) return;
      const point = points[from + index];
      point.total += value;
      point.groups[group] = (point.groups[group] ?? 0) + value;
    });
  }
  return points;
}
