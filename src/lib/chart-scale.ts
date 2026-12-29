export interface Scale {
  low: number;
  high: number;
  ticks: number[];
}

/** Round amounts across every value, about `count` steps apart. */
export function getMoneyScale(values: number[], count = 4): Scale {
  const least = Math.min(...values);
  const most = Math.max(...values);
  // Nothing happens to a flat line, but it still needs a scale around it
  const span = most - least || Math.max(Math.abs(most) * 0.1, 100);
  const rough = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = magnitude * ([1, 2, 5].find((round) => round * magnitude >= rough) ?? 10);
  // Up to the next round amount, unless that's a lot of room for very little
  const reach = (steps: number) => (steps % 1 > 0.2 ? Math.ceil(steps) : steps);
  const low = -reach(-least / step) || 0;
  const high = most === least ? low + count : reach(most / step);
  const first = Math.ceil(low);
  const last = Math.floor(high);
  return {
    low: low * step,
    high: high * step,
    ticks: Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step || 0),
  };
}

/** The months to mark from now to the end: four to six even steps. */
export function getMonthTicks(months: number): number[] {
  const step = [3, 6, 12, 24, 48, 60].find((size) => months / size <= 6) ?? 120;
  const ticks: number[] = [];
  for (let month = 0; month < months; month += step) ticks.push(month);
  // The end always has its mark, and nothing crowds it
  if (ticks.length > 1 && months - ticks[ticks.length - 1] < step * 0.75) ticks.pop();
  return [...ticks, months];
}
