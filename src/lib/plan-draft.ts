import type { BudgetPlan } from "@/types/budget";
import type { ImportedData } from "@/lib/account-import";
import {
  createCategory,
  createId,
  getCategoryPath,
  getTopLevelCategories,
  isSavingsName,
  nextIncomeSortOrder,
  nextItemSortOrder,
} from "@/lib/budget-plan";
import type { DesignLanguage } from "@/lib/design-language";
import { isCardPayment, matchCategory, plainName, sendCategoryTo, type SpendingLog } from "@/lib/spending";

/** A category from an import, with what usually goes through it in a month. */
export interface DraftRow {
  key: string;
  /** The source's own category, outermost first. */
  path: string[];
  label: string;
  isIncome: boolean;
  /** Monthly, in whole dollars. */
  amount: number;
}

/** A category the plan covers already, with the amount planned for it. */
export interface PlannedRow extends DraftRow {
  /** Two categories can share one item, which then counts once. */
  itemId: string;
  /** What it's called in the plan. */
  plannedAs: string;
  /** The top-level category it's under there, if any. */
  under: string | null;
}

export interface PlanDraft {
  /** Only what the plan doesn't have yet, largest first. */
  rows: DraftRow[];
  /** What it does have, which an import leaves alone. Largest first. */
  planned: PlannedRow[];
  /** Full months behind the averages. */
  months: number;
  /** Full months there are. */
  monthsAvailable: number;
  /** Spending without a category, which has no place in the plan: in a month, and so far in this one. */
  uncategorized: { monthly: number; thisMonth: number };
}

/** Long enough for yearly bills, short enough to be about how someone lives now. */
export const USUAL_MONTHS = 12;

const nextMonth = (month: string) => {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
};

/** Months to average over: finished ones, starting when there's a whole month of history. */
function getFullMonths({ transactions, since, until }: ImportedData): Set<string> {
  const months: string[] = [];
  const oldest = transactions.reduce((first, { date }) => (date < first ? date : first), until);
  for (let month = oldest.slice(0, 7); month < until.slice(0, 7); month = nextMonth(month)) {
    months.push(month);
  }
  // History that starts after the period does probably starts part way through a month.
  if (months.length > 1 && months[0] > since.slice(0, 7)) months.shift();
  return new Set(months);
}

/**
 * What a normal month looks like, by category. Averages, not medians, so yearly
 * bills count and the total matches what really leaves the account.
 */
export function draftPlan(plan: BudgetPlan, data: ImportedData, over = USUAL_MONTHS): PlanDraft {
  const available = getFullMonths(data);
  const fullMonths = new Set([...available].slice(-over));
  const months = Math.max(1, fullMonths.size);
  const thisMonth = data.until.slice(0, 7);
  const totals = new Map<string, { path: string[]; isIncome: boolean; cents: number }>();
  let uncategorized = 0;
  let uncategorizedNow = 0;
  for (const { date, label, amount, category, kind } of data.transactions) {
    // The purchases on the card count already.
    if (kind === "excluded" || (!category && isCardPayment(label))) continue;
    // A first month in progress is better than nothing. Otherwise a purchase outside
    // the average still needs its category in the plan, so only its amount is left out.
    const counts = fullMonths.size === 0 || fullMonths.has(date.slice(0, 7));
    const cents = counts ? Math.round(amount * 100) : 0;
    if (!category) {
      uncategorized += Math.max(0, cents);
      if (date.startsWith(thisMonth)) uncategorizedNow += Math.max(0, amount);
      continue;
    }
    const key = category.join("\n");
    const total = totals.get(key) ?? { path: category, isIncome: kind === "income", cents: 0 };
    total.cents += cents;
    totals.set(key, total);
  }

  const items = new Map(plan.budgetItems.map((item) => [item.id, item]));
  const incomes = new Map(plan.incomeItems.map((item) => [plainName(item.label), item]));
  const rows: DraftRow[] = [];
  const planned: PlannedRow[] = [];
  for (const [key, { path, isIncome, cents }] of totals) {
    const amount = Math.max(0, Math.round((isIncome ? -cents : cents) / 100 / months));
    const label = path[path.length - 1];
    const row = { key, path, label, isIncome, amount };
    const item = isIncome ? undefined : items.get(matchCategory(plan, path) ?? "");
    const known = isIncome ? incomes.get(plainName(label)) : item;
    if (known) {
      const under = getCategoryPath(plan, item?.categoryId ?? "")[0]?.name ?? null;
      planned.push({ ...row, itemId: known.id, amount: known.amount, plannedAs: known.label, under });
    } else if (!isIncome || amount > 0) rows.push(row);
  }
  const largestFirst = (a: DraftRow, b: DraftRow) => b.amount - a.amount;
  return {
    rows: rows.sort(largestFirst),
    planned: planned.sort(largestFirst),
    months,
    monthsAvailable: available.size,
    uncategorized: { monthly: Math.round(uncategorized / 100 / months), thisMonth: Math.round(uncategorizedNow) },
  };
}

/** Under the starter categories, or under the groups they came in. */
export type Arrangement = "starters" | "groups";

export const INCOME_HEADING = "Income";
const NO_GROUP = "Other";

const STARTERS = ["Needs", "Wants", "Savings"];

/** Things people can't easily go without. A first guess, since rows can be dragged elsewhere. */
const NEEDS =
  /\b(?:rent|mortgage|hous\w*|home|condo|bills?|utilit\w*|hydro|electric\w*|water|heat\w*|internet|wi-?fi|phone|mobile|cell\w*|grocer\w*|insurance|health\w*|medic\w*|dent\w*|pharm\w*|doctor|vision|therapy|trans(?:it|port\w*)|commut\w*|gas|fuel|car|auto\w*|parking|child\w*|kids?|daycare|school|education|tuition|pets?|vet|bank\w*|fees?|tax(?:es)?|loans?|debts?)\b/i;
const WANTS =
  /\b(?:restaurants?|dining|takeout|coffee|bars?|alcohol|entertainment|fun|shopping|cloth\w*|hobb\w*|travel|vacations?|trips?|gifts?|subscriptions?|streaming|games?|gaming)\b/i;

export function headingFor({ path, isIncome }: DraftRow, arrangement: Arrangement): string {
  if (isIncome) return INCOME_HEADING;
  if (arrangement === "groups") return path.length > 1 ? path[0] : NO_GROUP;
  // Someone who keeps such a group has decided already.
  const group = STARTERS.find((name) => new RegExp(`^${name.slice(0, -1)}s?$`, "i").test(plainName(path[0])));
  if (group && path.length > 1) return group;
  // Its own name says more than its group's.
  for (const name of [...path].reverse()) {
    if (isSavingsName(name)) return "Savings";
    if (WANTS.test(name)) return "Wants";
    if (NEEDS.test(name)) return "Needs";
  }
  return "Wants";
}

/** The same categories they had there, when they had grouped them. */
export function getUsualArrangement({ rows, planned }: PlanDraft): Arrangement {
  return [...rows, ...planned].some(({ path, isIncome }) => !isIncome && path.length > 1) ? "groups" : "starters";
}

/** Adds the rows to the plan, and points their purchases at the new items. */
export function applyDraft(
  current: BudgetPlan,
  log: SpendingLog,
  rows: DraftRow[],
  arrangement: Arrangement,
  designLanguage?: DesignLanguage,
): { plan: BudgetPlan; log: SpendingLog } {
  let plan = current;
  const placed: { path: string[]; id: string }[] = [];
  for (const row of rows) {
    const { label, amount } = row;
    if (row.isIncome) {
      const item = { id: createId(), label, amount, sortOrder: nextIncomeSortOrder(plan) };
      plan = { ...plan, incomeItems: [...plan.incomeItems, item] };
      continue;
    }
    const heading = headingFor(row, arrangement);
    let category = getTopLevelCategories(plan).find(
      ({ name }) => plainName(name) === plainName(heading),
    );
    if (!category) {
      category = createCategory(plan, heading, { designLanguage });
      plan = { ...plan, categories: [...plan.categories, category] };
    }
    const id = createId();
    const item = { id, label, amount, categoryId: category.id, sortOrder: nextItemSortOrder(plan, category.id) };
    plan = { ...plan, budgetItems: [...plan.budgetItems, item] };
    placed.push({ path: row.path, id });
  }

  if (arrangement === "groups" && placed.length > 0) {
    // Starters nobody used would sit empty among the person's own.
    const used = new Set([
      ...plan.budgetItems.map(({ categoryId }) => categoryId),
      ...plan.categories.map(({ parentCategoryId }) => parentCategoryId),
    ]);
    plan = {
      ...plan,
      categories: plan.categories.filter(({ id, isDefault }) => !isDefault || used.has(id)),
    };
  }
  return {
    plan,
    log: placed.reduce((next, { path, id }) => sendCategoryTo(next, plan, path, id), log),
  };
}
