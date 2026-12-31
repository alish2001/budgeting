import {
  getCategoryById,
  getCategoryPath,
  getChildCategories,
  isSavingsCategory,
} from "@/lib/budget-plan";
import { getCategoryIcon, guessCategoryIcon, type CategoryIconId } from "@/lib/category-icons";
import {
  createResolver,
  NOT_SPENDING,
  type MonthSummary,
  type SpendingLog,
  type Transaction,
} from "@/lib/spending";
import { getDebtPayments, getMoves } from "@/lib/transfers";
import type { BudgetPlan } from "@/types/budget";

export type EntryKind = "spending" | "saving" | "unsorted" | "transfer" | "in" | "left-out";

/** One line of what happened, with where it belongs. */
export interface Entry {
  transaction: Transaction;
  title: string;
  /** What counts of it, which for a debt payment can be less than what was paid. */
  amount: number;
  kind: EntryKind;
  /** What it's called, most precise last: "Needs", "Housing", "Rent". */
  path: string[];
  icon: CategoryIconId | null;
  /** Whose colour it takes: the top-level category. */
  colorOf: string | null;
  /** What kind of transfer it is, by its category. */
  group?: string;
}

/** A category, something in the plan, or whatever went straight to the category itself. */
export interface Branch {
  id: string;
  label: string;
  isCategory: boolean;
  icon: CategoryIconId;
  colorOf: string | null;
  planned: number;
  actual: number;
  branches: Branch[];
  entries: Entry[];
}

const toCents = (amount: number) => Math.round(amount * 100);

/** An item's own icon says more than its category's, when its name means something. */
function iconFor(plan: BudgetPlan, categoryId: string | null, label?: string): CategoryIconId {
  const own = label ? guessCategoryIcon(label) : "misc";
  if (own !== "misc") return own;
  const category = categoryId ? getCategoryById(plan, categoryId) : undefined;
  return category ? getCategoryIcon(category) : "misc";
}

/** Everything in a summary, newest first. Both sides of a move are one line. */
export function listEntries(plan: BudgetPlan, log: SpendingLog, summary: MonthSummary): Entry[] {
  const resolve = createResolver(plan, log);
  const payments = getDebtPayments(plan, log);
  const items = new Map(plan.budgetItems.map((item) => [item.id, item]));

  const entries = [...summary.groups, ...summary.unsorted].flatMap(({ transactions }) =>
    transactions.map((transaction): Entry => {
      const found = payments.get(transaction.id) ?? resolve(transaction.target);
      const place = found === NOT_SPENDING ? null : found;
      const base = { transaction, title: transaction.label, amount: transaction.amount };
      if (!place) return { ...base, kind: "unsorted", path: [], icon: null, colorOf: null };
      const categories = getCategoryPath(plan, place.categoryId ?? "");
      const item = place.itemId ? items.get(place.itemId) : undefined;
      return {
        ...base,
        kind: isSavingsCategory(plan, place.categoryId) ? "saving" : "spending",
        path: [...categories.map(({ name }) => name), ...(item ? [item.label] : [])],
        icon: iconFor(plan, place.categoryId, item?.label),
        colorOf: categories[0]?.id ?? null,
      };
    }),
  );

  for (const move of getMoves(plan, log, summary.transfers)) {
    const { from, to, transaction, amount } = move;
    entries.push({
      transaction,
      title: describeMove(move),
      amount: from || to || transaction.amount > 0 ? amount : transaction.amount,
      kind: "transfer",
      path: ["Transfer"],
      icon: null,
      colorOf: null,
      group: move.kind,
    });
  }
  for (const transaction of summary.notSpending) {
    const isIn = transaction.amount < 0;
    entries.push({
      transaction,
      title: transaction.label,
      amount: transaction.amount,
      kind: isIn ? "in" : "left-out",
      path: [isIn ? "Money in" : "Not counted"],
      icon: null,
      colorOf: null,
    });
  }
  const order = new Map(log.transactions.map(({ id }, index) => [id, index]));
  return entries.sort(
    (a, b) =>
      b.transaction.date.localeCompare(a.transaction.date) ||
      order.get(b.transaction.id)! - order.get(a.transaction.id)!,
  );
}

function describeMove({ from, to, transaction }: ReturnType<typeof getMoves>[number]): string {
  if (from && to) return `${from} → ${to}`;
  if (to) return `${transaction.label} → ${to}`;
  if (from && transaction.amount < 0) return `${from} → ${transaction.label}`;
  return transaction.label;
}

/**
 * The same entries by category, nested the way the plan is, largest first at every level.
 * Categories with nothing planned and nothing spent are left out.
 */
export function growBranches(
  plan: BudgetPlan,
  log: SpendingLog,
  summary: MonthSummary,
  entries: Entry[],
): Branch[] {
  const resolve = createResolver(plan, log);
  const payments = getDebtPayments(plan, log);
  const byPlace = new Map<string, Entry[]>();
  const put = (id: string, entry: Entry) => {
    const list = byPlace.get(id);
    if (list) list.push(entry);
    else byPlace.set(id, [entry]);
  };
  for (const entry of entries) {
    if (entry.kind !== "spending" && entry.kind !== "saving") continue;
    const place = payments.get(entry.transaction.id) ?? resolve(entry.transaction.target);
    if (place && place !== NOT_SPENDING) put(place.itemId ?? place.categoryId ?? NOWHERE, entry);
  }
  const lines = new Map(summary.groups.flatMap((group) => group.lines.map((line) => [line.id, line])));

  const sumOf = (list: Entry[]) => list.reduce((sum, { amount }) => sum + toCents(amount), 0) / 100;
  const add = (values: number[]) => values.reduce((sum, value) => sum + toCents(value), 0) / 100;
  const bySize = (a: Branch, b: Branch) => b.actual - a.actual || b.planned - a.planned;

  const growItems = (categoryId: string | null, colorOf: string | null): Branch[] =>
    plan.budgetItems.flatMap((item) => {
      const line = lines.get(item.id);
      if (item.categoryId !== categoryId || !line) return [];
      const own = byPlace.get(item.id) ?? [];
      if (line.planned <= 0 && own.length === 0) return [];
      return [{
        id: item.id, label: item.label, isCategory: false, icon: iconFor(plan, categoryId, item.label), colorOf,
        planned: line.planned, actual: sumOf(own), branches: [], entries: own,
      }];
    });

  const grow = (id: string | null, label: string, colorOf: string | null): Branch => {
    const inside = [
      ...(id ? getChildCategories(plan, id).map((child) => grow(child.id, child.name, colorOf)) : []),
      ...growItems(id, colorOf),
    ].filter(({ planned, actual, entries: own, branches }) => planned > 0 || actual !== 0 || own.length + branches.length > 0);
    const direct = byPlace.get(id ?? NOWHERE) ?? [];
    const icon = iconFor(plan, id);
    const branches = [...inside].sort(bySize);
    // Beside other parts, what went to the category itself needs a name of its own
    if (direct.length > 0 && inside.length > 0) {
      branches.push({
        id: `${id}:other`, label: `Other ${label.toLowerCase()}`, isCategory: false, icon, colorOf,
        planned: 0, actual: sumOf(direct), branches: [], entries: direct,
      });
    }
    return {
      id: id ?? NOWHERE, label, isCategory: true, icon, colorOf, branches,
      planned: add(inside.map(({ planned }) => planned)),
      actual: add([...inside.map(({ actual }) => actual), sumOf(direct)]),
      entries: inside.length > 0 ? [] : direct,
    };
  };

  return summary.groups
    .map((group) => grow(group.categoryId, group.label, group.categoryId))
    .filter(({ branches, entries: own }) => branches.length + own.length > 0)
    .sort(bySize);
}

const NOWHERE = "unassigned";

