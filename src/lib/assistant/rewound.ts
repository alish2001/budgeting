import type { HoldingRow } from "@/backend/queries";
import { holdingsAt, stepOf, toPoints } from "@/components/rewind/series";
import { GROUPS } from "@/components/rewind/worth-chart";
import type { RewoundPast } from "@/lib/assistant/stage";

const MOST_HELD = 15;
const MOST_CHANGES = 8;
const MOST_MOMENTS = 12;

const round = (value: number) => Math.round(value);
const keyOf = ({ accountId, assetId }: HoldingRow) => `${accountId}|${assetId}`;
const nameOf = ({ account, asset, assetKind }: HoldingRow) => (assetKind === "currency" || asset === account ? account : `${asset} in ${account}`);

/** A year back, and the 28th for the one day that isn't in every year. */
const yearBefore = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4).replace("-02-29", "-02-28")}`;

/** One day in Rewind in a few lines: what there was, and what made the difference since another day. */
export function describeDay(past: RewoundPast, step: number, { asked, since }: { asked?: string; since?: string } = {}) {
  const { days, holdings, moments, gaps } = past;
  const points = toPoints(days, holdings);
  const point = points[step];
  const rows = holdingsAt(holdings, step);
  const size = rows.reduce((sum, { value }) => sum + Math.abs(value), 0);
  const estimated = rows.reduce((sum, { value, isEstimate }) => sum + (isEstimate ? Math.abs(value) : 0), 0);
  const biggest = [...rows].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  const from = step === 0 ? null : Math.min(step - 1, stepOf(days, since ?? yearBefore(point.on)));
  return {
    day: point.on,
    ...(asked && asked < days[0] && { note: `Nothing is known before ${days[0]}, so this is the first day there is.` }),
    netWorth: round(point.total),
    madeOf: GROUPS.flatMap(({ id, label }) => (round(point.groups[id] ?? 0) === 0 ? [] : [`${label} ${round(point.groups[id]!)}`])),
    held: biggest.slice(0, MOST_HELD).map((row) => `${nameOf(row)} | ${round(row.value)}${row.isEstimate ? " | worked out" : ""}`),
    ...(biggest.length > MOST_HELD && { notShown: biggest.length - MOST_HELD }),
    ...(estimated > 0 && { workedOutPercent: round((estimated / size) * 100) }),
    ...(from !== null && { compared: compare(past, from, step, points[from].total, point.total) }),
    netWorthToday: round(points.at(-1)!.total),
    firstDay: days[0],
    moments: moments.filter(({ on }) => on <= point.on).slice(-MOST_MOMENTS).map(({ on, label }) => `${on} ${label}`),
    ...(gaps.length > 0 && { notCounted: gaps.map(({ asset, pricedFrom }) => (pricedFrom ? `${asset} before ${pricedFrom}` : asset)) }),
  };
}

function compare({ days, holdings }: RewoundPast, from: number, to: number, before: number, after: number) {
  const then = new Map(holdingsAt(holdings, from).map((row) => [keyOf(row), row]));
  const now = new Map(holdingsAt(holdings, to).map((row) => [keyOf(row), row]));
  const changes = [...new Set([...then.keys(), ...now.keys()])].map((key) => {
    const [old, current] = [then.get(key), now.get(key)];
    const text = !old ? "wasn’t there" : !current ? "gone since" : `was ${round(old.value)}`;
    return { by: (current?.value ?? 0) - (old?.value ?? 0), line: nameOf((current ?? old)!), text };
  }).filter(({ by }) => round(by) !== 0).sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const shown = changes.slice(0, MOST_CHANGES);
  const rest = changes.slice(MOST_CHANGES).reduce((sum, { by }) => sum + by, 0);
  const sign = (value: number) => `${value > 0 ? "+" : ""}${round(value)}`;
  return {
    since: days[from],
    netWorthThen: round(before),
    change: round(after - before),
    mostBecauseOf: shown.map(({ by, line, text }) => `${line} ${sign(by)} (${text})`),
    ...(round(rest) !== 0 && { everythingElse: round(rest) }),
  };
}
