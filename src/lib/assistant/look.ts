import type { BudgetPlan, Scenario } from "@/types/budget";
import { getAssets, getNetWorth } from "@/lib/assets";
import {
  getCategoriesInTreeOrder,
  getCategoryPath,
  getItemsForCategory,
  getSortedIncomeItems,
  getSubtreeCategoryIds,
  getTotalIncome,
  getUnbudgetedAmount,
  isBalanceOnly,
  isSavingsCategory,
} from "@/lib/budget-plan";
import { getDebts } from "@/lib/debt";
import { createResolver, merchantKey, NOT_SPENDING, type Place, type SpendingLog, type Transaction } from "@/lib/spending";
import type { ToolInput } from "@/lib/assistant/tools";

/** What the assistant gets to read, always as short text or plain rows. */

export type RefKind = "n" | "i" | "c" | "a" | "s" | "t";

/** Short names for long ids, the same all through a conversation. */
export class Refs {
  private readonly byId = new Map<string, string>();
  private readonly byRef = new Map<string, string>();
  private readonly counts = new Map<RefKind, number>();

  of(kind: RefKind, id: string): string {
    const known = this.byId.get(kind + id);
    if (known) return known;
    const count = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, count);
    const ref = `${kind}${count}`;
    this.byId.set(kind + id, ref);
    this.byRef.set(ref, id);
    return ref;
  }

  find(ref: string): { kind: RefKind; id: string } | null {
    const id = this.byRef.get(ref.trim());
    return id ? { kind: ref.trim()[0] as RefKind, id } : null;
  }
}

const round = (value: number) => Math.round(value * 100) / 100;
/** One line, whatever someone typed or a bank sent. */
const quote = (text: string) => `"${text.replace(/["\n\r<>]+/g, " ").trim().slice(0, 80)}"`;

function describeScenario(scenario: Scenario): string {
  if (scenario.kind === "cash") return `${round(scenario.amount)} ${scenario.repeats === "monthly" ? "a month" : "once"}`;
  return `price ${round(scenario.price)}${scenario.loan ? `, ${scenario.loan.downPayment} down, ${scenario.loan.annualRate}% over ${scenario.loan.months} months` : ""}`;
}

/** Everything on the site, as the person has it now. */
export function describeScreen(plan: BudgetPlan, log: SpendingLog, refs: Refs, page: string, today: string): string {
  const lines = [`Page: ${page}. Today: ${today}. Plan ${quote(plan.name ?? "Untitled")}. Amounts a month, in dollars.`, "Income"];
  const income = getSortedIncomeItems(plan);
  for (const item of income) {
    lines.push(`  ${refs.of("n", item.id)} ${quote(item.label)} ${round(item.amount)}${item.pay ? " (worked out from a salary)" : ""}`);
  }
  if (income.length === 0) lines.push("  none yet");

  const item = (id: string, label: string, amount: number, isFromPay: boolean) =>
    `${refs.of("i", id)} ${quote(label)} ${round(amount)}${isFromPay ? " (out of a salary)" : ""}`;
  lines.push("Categories, with planned spending");
  for (const { category, depth } of getCategoriesInTreeOrder(plan)) {
    const pad = "  ".repeat(depth + 1);
    const target = category.targetPercentage > 0 ? `, target ${category.targetPercentage}%` : "";
    lines.push(`${pad}${refs.of("c", category.id)} ${quote(category.name)}${isSavingsCategory(plan, category.id) ? " saving" : ""}${target}`);
    for (const line of getItemsForCategory(plan, category.id)) {
      lines.push(`${pad}  ${item(line.id, line.label, line.amount, Boolean(line.fromPay))}`);
    }
  }
  const loose = getItemsForCategory(plan, null).filter((line) => !isBalanceOnly(line));
  if (loose.length > 0) lines.push("  No category", ...loose.map((line) => `    ${item(line.id, line.label, line.amount, Boolean(line.fromPay))}`));
  lines.push(`Total income ${round(getTotalIncome(plan))}, left over ${round(getUnbudgetedAmount(plan))}`);

  const assets = getAssets(plan);
  if (assets.length > 0) lines.push("Owned");
  for (const asset of assets) lines.push(`  ${refs.of("a", asset.id)} ${quote(asset.label)} ${round(asset.value)} ${asset.kind}`);
  const debts = getDebts(plan);
  if (debts.length > 0) lines.push("Owed");
  for (const { id, label, debt, amount } of debts) {
    lines.push(`  ${refs.of("i", id)} ${quote(label)} ${round(debt.balance)} at ${debt.annualRate}%, ${round(amount)} a month`);
  }
  lines.push(`Net worth ${round(getNetWorth(plan))}`);

  if (plan.scenarios?.length) lines.push("In Lab");
  for (const scenario of plan.scenarios ?? []) {
    lines.push(`  ${refs.of("s", scenario.id)} ${quote(scenario.label)} ${describeScenario(scenario)}, ${scenario.startMonth}${scenario.isOff ? ", off" : ""}`);
  }

  const { transactions } = log;
  if (transactions.length === 0) return [...lines, "Purchases: none yet"].join("\n");
  const resolve = createResolver(plan, log);
  const waiting = transactions.filter(({ target }) => resolve(target) === null).length;
  const dates = transactions.map(({ date }) => date).sort();
  lines.push(`Purchases: ${transactions.length} from ${dates[0]} to ${dates.at(-1)}, ${waiting} not sorted into the plan`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Purchases
// ---------------------------------------------------------------------------

/** What a shop is called, here and in everything the assistant hears about it. */
export function nameShop(log: SpendingLog, transaction: Transaction): string {
  return log.tags?.own[transaction.id]?.shop ?? log.tags?.shops[merchantKey(transaction.label)]?.name ?? transaction.label.trim();
}

/** Merchant keys by the names a shop goes by, in lower case. */
export function getShopKeys(log: SpendingLog): Map<string, Set<string>> {
  const known = new Map<string, Set<string>>();
  for (const transaction of log.transactions) {
    const key = merchantKey(transaction.label);
    for (const name of [nameShop(log, transaction), transaction.label.trim(), key]) {
      const lower = name.toLowerCase();
      known.set(lower, (known.get(lower) ?? new Set()).add(key));
    }
  }
  return known;
}

export function describePlace(plan: BudgetPlan, place: Place | null | typeof NOT_SPENDING): string {
  if (place === NOT_SPENDING) return "Not spending";
  if (!place) return "Waiting to be sorted";
  const path = getCategoryPath(plan, place.categoryId ?? "").map(({ name }) => name);
  const item = plan.budgetItems.find(({ id }) => id === place.itemId)?.label;
  return [...path, ...(item ? [item] : [])].join(" › ") || "No category";
}

type Query = Partial<ToolInput<"find_purchases">>;

export interface Found {
  purchases: Transaction[];
  /** Matching transfers and card payments, which aren’t spending. */
  leftOut: number;
}

/** Every word has to appear somewhere: "tims toronto" finds "TIM HORTONS TORONTO" only by its own words. */
export function findPurchases(plan: BudgetPlan, log: SpendingLog, query: Query, refs: Refs): Found | { problem: string } {
  const plain = (text: string) => text.toLowerCase().replace(/['’]/g, "");
  const words = plain(query.text ?? "").split(/\s+/).filter(Boolean);
  const resolve = createResolver(plan, log);
  let inside: ((place: Place) => boolean) | null = null;
  if (query.in) {
    const found = refs.find(query.in);
    if (found?.kind === "i") inside = (place) => place.itemId === found.id;
    else if (found?.kind === "c") {
      const ids = new Set(getSubtreeCategoryIds(plan.categories, found.id));
      inside = (place) => place.categoryId !== null && ids.has(place.categoryId);
    } else return { problem: `${query.in} isn’t a category or a plan item.` };
  }
  const purchases: Transaction[] = [];
  let leftOut = 0;
  for (const transaction of log.transactions) {
    const { date, amount } = transaction;
    if ((query.from && date < query.from) || (query.to && date > query.to)) continue;
    if ((query.least !== undefined && amount < query.least) || (query.most !== undefined && amount > query.most)) continue;
    const place = resolve(transaction.target);
    if (query.waiting && place !== null) continue;
    if (inside && (place === null || place === NOT_SPENDING || !inside(place))) continue;
    if (words.length > 0) {
      const shop = log.tags?.shops[merchantKey(transaction.label)];
      const own = log.tags?.own[transaction.id];
      const text = plain(
        [transaction.label, nameShop(log, transaction), transaction.category, transaction.note, ...(own?.path ?? shop?.path ?? []),
          ...(place && place !== NOT_SPENDING ? [describePlace(plan, place)] : [])].join(" "),
      );
      if (!words.every((word) => text.includes(word))) continue;
    }
    if (place === NOT_SPENDING) leftOut += 1;
    else purchases.push(transaction);
  }
  return { purchases, leftOut };
}

export function summarizePurchases(
  plan: BudgetPlan,
  log: SpendingLog,
  { purchases, leftOut }: Found,
  { group = "none", show = 20 }: Query,
  refs: Refs,
): Record<string, unknown> {
  const resolve = createResolver(plan, log);
  const placeOf = (transaction: Transaction) => describePlace(plan, resolve(transaction.target));
  const base = {
    count: purchases.length,
    total: round(purchases.reduce((sum, { amount }) => sum + amount, 0)),
    ...(leftOut > 0 && { leftOutAsNotSpending: leftOut }),
  };
  if (group === "none") {
    const rows = [...purchases].sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date)).slice(0, show);
    return {
      ...base,
      rows: rows.map((transaction) => ({
        ref: refs.of("t", transaction.id),
        date: transaction.date,
        shop: nameShop(log, transaction),
        amount: round(transaction.amount),
        place: placeOf(transaction),
        ...(transaction.note && { note: transaction.note.slice(0, 80) }),
      })),
      ...(purchases.length > show && { notShown: purchases.length - show }),
    };
  }
  const nameOf = (transaction: Transaction): string => {
    if (group === "month") return transaction.date.slice(0, 7);
    if (group === "place") return placeOf(transaction);
    if (group === "shop") return nameShop(log, transaction);
    const path = log.tags?.own[transaction.id]?.path ?? log.tags?.shops[merchantKey(transaction.label)]?.path;
    return path?.slice(0, 2).join(" › ") ?? transaction.category ?? "Not described";
  };
  const groups = new Map<string, { total: number; count: number }>();
  for (const transaction of purchases) {
    const name = nameOf(transaction);
    const entry = groups.get(name) ?? { total: 0, count: 0 };
    groups.set(name, { total: entry.total + transaction.amount, count: entry.count + 1 });
  }
  const rows = [...groups].map(([name, { total, count }]) => ({ [group]: name, total: round(total), count }));
  if (group === "month") rows.sort((a, b) => String(a.month).localeCompare(String(b.month)));
  else rows.sort((a, b) => Number(b.total) - Number(a.total));
  return { ...base, rows: rows.slice(0, show), ...(rows.length > show && { notShown: rows.length - show }) };
}

export interface ShopRow {
  shop: string;
  total: number;
  count: number;
  importedAs?: string;
  kind?: string[];
}

/** Shops by what was spent there, with the words already in use for their kinds. */
export function listShops(plan: BudgetPlan, log: SpendingLog, withoutKind: boolean): { shops: ShopRow[]; kinds: string[] } {
  const resolve = createResolver(plan, log);
  const shops = new Map<string, ShopRow>();
  const kinds = new Map<string, number>();
  for (const { path } of Object.values(log.tags?.shops ?? {})) {
    const name = path.join(" › ");
    kinds.set(name, (kinds.get(name) ?? 0) + 1);
  }
  for (const transaction of log.transactions) {
    if (resolve(transaction.target) === NOT_SPENDING) continue;
    const key = merchantKey(transaction.label);
    const kind = log.tags?.shops[key]?.path;
    if (withoutKind && kind) continue;
    const shop = nameShop(log, transaction);
    const row = shops.get(shop) ?? { shop, total: 0, count: 0, ...(transaction.category && { importedAs: transaction.category }), ...(kind && { kind }) };
    shops.set(shop, { ...row, total: round(row.total + transaction.amount), count: row.count + 1 });
  }
  return {
    shops: [...shops.values()].sort((a, b) => b.total - a.total),
    kinds: [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([name]) => name),
  };
}
