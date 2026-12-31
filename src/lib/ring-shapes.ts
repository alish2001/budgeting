import type { BudgetPlan } from "@/types/budget";
import { localToday } from "@/lib/bank-csv";
import { getNetWorthOutlook } from "@/lib/assets";
import { getCountedCategories, getSubtreeItems, getTotalBudgeted, getTotalIncome, getUnbudgetedAmount, planFromSerialized } from "@/lib/budget-plan";
import { resolveCategoryColor, type DesignLanguage } from "@/lib/design-language";
import { SAMPLE_PLAN } from "@/lib/sample-plan";
import { projectNetWorth } from "@/lib/projection";
import { listEntries } from "@/lib/overview";
import { summarizeMonth, type SpendingLog } from "@/lib/spending";
import type { DashboardView } from "@/lib/url-state";

export type Rgb = readonly [number, number, number];

/** Part of a ring. Distances are in shares of the logo's radius, angles in turns from the top. */
export interface Arc {
  x: number;
  y: number;
  radius: number;
  width: number;
  from: number;
  to: number;
  /** Null for the colour of the text around it. */
  color: Rgb | null;
  alpha: number;
}

/** Every shape has this many arcs, so any one can turn into any other. */
export const ARC_COUNT = 40;

/** The logo's own proportions. */
const OUTER = { radius: 0.805, width: 0.39 };
const INNER = { radius: 0.44, width: 0.1 };
const GAP = 0.004;

/** The logo with your numbers: the gap is what's left over, the notch is today. */
export interface LogoState {
  gap: number;
  notch: number;
}

export function getLogoState(plan: BudgetPlan, today = new Date()): LogoState {
  const income = getTotalIncome(plan);
  const share = income > 0 ? getUnbudgetedAmount(plan) / income : 1 / 12;
  const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  return { gap: Math.min(0.6, Math.max(0.02, share)), notch: (today.getDate() - 0.5) / days };
}

export function toRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

const arc = (part: Partial<Arc>): Arc => ({ x: 0, y: 0, ...OUTER, from: 0, to: 1, color: null, alpha: 1, ...part });

function innerRing({ notch }: LogoState): Arc {
  return arc({ ...INNER, from: notch + 0.012, to: notch + 0.988 });
}

/** Fills a shape up to the full count. Spares wait, unseen, inside the last arc that shows. */
function fill(arcs: Arc[]): Arc[] {
  const shown = arcs.slice(0, ARC_COUNT);
  const spare = { ...shown[shown.length - 1], alpha: 0 };
  return [...shown, ...Array.from({ length: ARC_COUNT - shown.length }, () => spare)];
}

/** Each ring can start part of the way round, as the logo does when hovered. */
export function getLogoShape(logo: LogoState, [outer, inner] = [0, 0]): Arc[] {
  const notched = innerRing(logo);
  return fill([
    { ...notched, from: notched.from + inner, to: notched.to + inner },
    arc({ from: outer, to: outer + 1 - logo.gap }),
  ]);
}

/** Plan: each category takes its share, and the gap stays open. */
function getPlanShape(slices: Slice[], logo: LogoState): Arc[] {
  return fill([innerRing(logo), ...slices.map(({ from, to, color }) => arc({ from, to: to - GAP, color }))]);
}

/** A day of the month: how much went out next to the biggest day, and mostly on what. */
export interface DaySpent {
  share: number;
  color: Rgb;
  isAhead: boolean;
}

export function getDays(plan: BudgetPlan, log: SpendingLog, language: DesignLanguage, today = localToday()): DaySpent[] {
  const summary = summarizeMonth(plan, log, today.slice(0, 7));
  const colors = new Map(plan.categories.map((category) => [
    category.id, toRgb(resolveCategoryColor(category.colorToken, category.sortOrder, language)),
  ]));
  const plain = [...colors.values()][0] ?? DAY_COLOR;
  const parts = summary.byDay.slice(1).map(() => new Map<string | null, number>());
  for (const { transaction, amount, kind, colorOf } of listEntries(plan, log, summary)) {
    if (kind !== "spending" && kind !== "unsorted") continue;
    const day = parts[Number(transaction.date.slice(8)) - 1];
    day.set(colorOf, (day.get(colorOf) ?? 0) + amount);
  }
  const totals = parts.map((day) => Math.max(0, [...day.values()].reduce((sum, amount) => sum + amount, 0)));
  // The day rent goes out would leave every other one flat
  const most = Math.sqrt(Math.max(...totals));
  const now = Number(today.slice(8));
  return parts.map((day, index) => {
    const biggest = [...day].sort(([, a], [, b]) => b - a)[0]?.[0];
    return {
      // Nothing bought yet: a made-up rhythm, as the other shapes borrow the sample plan
      share: most > 0 ? Math.sqrt(totals[index]) / most : 0.25 + 0.6 * Math.abs(Math.sin(index * 1.7) * Math.cos(index * 0.6)),
      color: (biggest && colors.get(biggest)) || (most > 0 ? plain : [...colors.values()][index % Math.max(1, colors.size)] ?? DAY_COLOR),
      isAhead: most > 0 && index >= now,
    };
  });
}

const DAY_COLOR: Rgb = [43, 159, 201];

/** Overview: a bar for every day of the month, going round like a clock. */
function getOverviewShape(days: DaySpent[], logo: LogoState): Arc[] {
  const base = 0.54;
  return fill([
    innerRing(logo),
    ...days.map(({ share, color, isAhead }, index) => {
      const width = isAhead ? 0.03 : 0.05 + 0.38 * share;
      return arc({
        radius: base + width / 2,
        width,
        from: index / days.length + GAP,
        to: (index + 1) / days.length - GAP,
        color: isAhead ? null : color,
        alpha: isAhead ? 0.25 : 1,
      });
    }),
  ]);
}

/** Flow: income in the middle, then categories, then what's in them. */
function getFlowShape(slices: Slice[]): Arc[] {
  const items = mergeSmallest(
    slices.flatMap((slice) => slice.items.map((item) => ({ ...item, color: slice.color }))),
    ARC_COUNT - 1 - slices.length,
  );
  return fill([
    arc({ radius: 0.3, width: 0.1 }),
    ...slices.map(({ from, to, color }) => arc({ radius: 0.55, width: 0.2, from, to: to - GAP, color })),
    ...items.map(({ from, to, color }) =>
      arc({ radius: 0.86, width: 0.22, from, to: Math.max(from + 0.001, to - GAP), color, alpha: 0.62 }),
    ),
  ]);
}

type Piece = Pick<Slice, "from" | "to" | "color">;

/** With more items than arcs, the thinnest join a neighbour in their category, so the ring stays whole. */
function mergeSmallest(pieces: Piece[], limit: number): Piece[] {
  const merged = [...pieces];
  while (merged.length > limit) {
    let best = -1;
    let least = Infinity;
    for (let index = 1; index < merged.length; index += 1) {
      const size = merged[index].to - merged[index - 1].from;
      if (merged[index].color === merged[index - 1].color && size < least) [best, least] = [index, size];
    }
    if (best === -1) break;
    merged.splice(best - 1, 2, { ...merged[best - 1], to: merged[best].to });
  }
  return merged;
}

const FUTURE_YEARS = 20;

/** Future: a ring for every year, like a tree's. */
function getFutureShape(plan: BudgetPlan, green: Rgb): Arc[] {
  const years = FUTURE_YEARS;
  const { netWorth } = getNetWorthOutlook(plan, years * 12);
  const values = projectNetWorth({ ...netWorth, months: years * 12 });
  const top = Math.max(...values, 1);
  const spread = (Math.max(...values) - Math.min(...values)) / top;
  // Nothing saved yet, or nothing changing, would leave a single dot or line
  const reach = (year: number) => (values[0] >= 0 && spread > 0.3 ? Math.max(0, values[year * 12]) / top : year / years);
  return fill(
    Array.from({ length: years + 1 }, (_, year) => {
      const isLast = year === years;
      return arc({
        radius: 0.06 + 0.92 * reach(year),
        width: isLast ? 0.03 : 0.011,
        color: green,
        alpha: isLast ? 1 : 0.25 + (0.5 * year) / years,
      });
    }),
  );
}

/** Lab: where you're going and where you'd go instead, with everything in between. */
function getLabShape(violet: Rgb): Arc[] {
  const strands = 16;
  return fill([
    ...Array.from({ length: strands }, (_, index) => {
      const blend = index / (strands - 1);
      const isLast = index === strands - 1;
      return arc({
        x: -0.16 + blend * 0.36,
        y: 0.06 - blend * 0.12,
        radius: 0.8 - blend * 0.2,
        width: isLast ? 0.03 : 0.008,
        color: index === 0 ? null : violet,
        alpha: index === 0 || isLast ? 1 : 0.22 + blend * 0.4,
      });
    }),
  ]);
}

/** What each section looks like. One with nothing in it yet borrows the sample plan's shape. */
export function getViewShape(
  view: DashboardView,
  plan: BudgetPlan,
  logo: LogoState,
  language: DesignLanguage,
  days: DaySpent[] = [],
): Arc[] {
  if (view === "overview" && days.length > 0) return getOverviewShape(days, logo);
  const own = getSlices(plan, language);
  const slices = own.length > 0 ? own : getSlices(getSample(), language);
  if (view === "flow") return getFlowShape(slices);
  if (view === "future") return getFutureShape(plan, [61, 220, 132]);
  if (view === "lab") return getLabShape([110, 95, 240]);
  if (view === "plan") return getPlanShape(slices, logo);
  return getLogoShape(logo);
}

let sample: BudgetPlan | undefined;
const getSample = () => (sample ??= planFromSerialized(SAMPLE_PLAN));

interface Slice {
  from: number;
  to: number;
  color: Rgb;
  items: { from: number; to: number }[];
}

function getSlices(plan: BudgetPlan, language: DesignLanguage): Slice[] {
  const whole = Math.max(getTotalIncome(plan), 1);
  const total = getTotalBudgeted(plan);
  const scale = 1 / Math.max(whole, total);
  let at = 0;
  return getCountedCategories(plan)
    .map((category) => {
      const from = at;
      const items = getSubtreeItems(plan, category.id)
        .filter((item) => item.amount > 0)
        .map((item) => {
          const start = at;
          at += item.amount * scale;
          return { from: start, to: at };
        });
      return { from, to: at, items, color: toRgb(resolveCategoryColor(category.colorToken, category.sortOrder, language)) };
    })
    .filter(({ from, to }) => to > from);
}
