import type { BudgetPlan, Scenario } from "@/types/budget";
import { isPurchase } from "@/lib/lab";
import { describeForAssistant } from "@/lib/lab-request";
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
import { CATEGORY_SEPARATOR, createResolver, merchantKey, NOT_SPENDING, type Place, type SpendingLog, type Transaction } from "@/lib/spending";
import { describeGrant } from "@/lib/stock";
import { findUntidyMoves } from "@/lib/assistant/moves";
import { getDebtPayments, getOwnAccounts } from "@/lib/transfers";
import type { ToolInput } from "@/lib/assistant/tools";
import { getUsualMonth, type UsualMonth } from "@/lib/usual-month";

/** What the assistant gets to read, always as short text or plain rows. */

/** Income, stock grant, plan item, category, asset, scenario, purchase and shop. */
export type RefKind = "n" | "g" | "i" | "c" | "a" | "s" | "t" | "h";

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
  if (!isPurchase(scenario)) return describeForAssistant(scenario);
  return `price ${round(scenario.price)}${scenario.loan ? `, ${scenario.loan.downPayment} down, ${scenario.loan.annualRate}% over ${scenario.loan.months} months` : ""}`;
}

/** Everything on the site, as the person has it now. */
export function describeScreen(plan: BudgetPlan, log: SpendingLog, refs: Refs, page: string, today: string): string {
  const lines = [`Page: ${page}. Today: ${today}. Plan ${quote(plan.name ?? "Untitled")}. Amounts a month, in dollars.`, "Income"];
  const income = getSortedIncomeItems(plan);
  for (const item of income) {
    lines.push(`  ${refs.of("n", item.id)} ${quote(item.label)} ${round(item.amount)}${item.pay ? " (worked out from a salary)" : ""}`);
    for (const grant of item.pay?.grants ?? []) {
      lines.push(`    ${refs.of("g", grant.id)} ${quote(grant.name)} stock that vests, not in the amount: ${describeGrant(grant)}, began ${grant.start}${grant.isPrivate ? ", private company" : ""}`);
    }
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
  const shops = new Set(transactions.filter(({ target }) => resolve(target) !== NOT_SPENDING).map(({ label }) => merchantKey(label)));
  const described = [...shops].filter((key) => log.tags?.shops[key]).length;
  lines.push(`Shops: ${shops.size}, ${described} described${described > 0 ? `. Kinds in use: ${listKinds(log).slice(0, 40).join(", ")}` : ""}`);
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

type Query = NonNullable<ToolInput<"query_purchases">["queries"]>[number];

/** Kinds already in use, the most common first. */
export function listKinds(log: SpendingLog): string[] {
  const kinds = new Map<string, number>();
  for (const { path } of Object.values(log.tags?.shops ?? {})) {
    const name = path.join(CATEGORY_SEPARATOR);
    kinds.set(name, (kinds.get(name) ?? 0) + 1);
  }
  return [...kinds].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

export interface Row {
  name: string;
  total: number;
  count: number;
  perMonth: number;
  /** A month, for places in the plan. */
  planned?: number;
  /** What the model calls it. */
  ref?: string;
  detail?: string;
}

export interface Answer {
  group: NonNullable<Query["group"]>;
  title?: string;
  count: number;
  total: number;
  perMonth: number;
  /** How long the purchases that were looked at go back, for the averages. */
  months: number;
  from: string;
  to: string;
  rows: Row[];
  notShown: number;
  /** Matching transfers and card payments, which aren’t spending. */
  leftOut: number;
  /** Shops without a kind, when that matters for the answer. */
  undescribed?: number;
  usual?: UsualMonth;
}

const DAYS_A_MONTH = 365.25 / 12;
/** Categories that say how much something mattered, not what it was. */
const NEED_WORDS: [RegExp, string][] = [
  [/^(needs?|essentials?|must[- ]haves?|fixed)$/i, "Need"],
  [/^(wants?|nice[- ]to[- ]haves?|fun|flexible)$/i, "Want"],
  [/^savings?$/i, "Saving"],
];

/** Everything a question can ask of one purchase. */
function createReader(plan: BudgetPlan, log: SpendingLog) {
  const resolve = createResolver(plan, log);
  const payments = getDebtPayments(plan, log);
  /** A payment to a planned debt counts on its item, like everywhere else, though it stays a transfer. */
  const asCounted = (line: Transaction): Transaction => {
    const payment = payments.get(line.id);
    return payment ? { ...line, amount: payment.amount } : line;
  };
  const placeOf = (transaction: Transaction) => payments.get(transaction.id) ?? resolve(transaction.target);
  const kindOf = (transaction: Transaction): string[] => {
    const described = log.tags?.own[transaction.id]?.path ?? log.tags?.shops[merchantKey(transaction.label)]?.path;
    if (described) return described;
    const place = placeOf(transaction);
    const planned = place && place !== NOT_SPENDING ? describePlace(plan, place).split(CATEGORY_SEPARATOR) : [];
    const path = NEED_WORDS.some(([words]) => words.test(planned[0] ?? "")) ? planned.slice(1) : planned;
    if (path.length > 0) return path;
    return transaction.category?.split(CATEGORY_SEPARATOR) ?? ["Not described"];
  };
  const needOf = (transaction: Transaction): string => {
    const said = log.tags?.own[transaction.id]?.tags?.need ?? log.tags?.shops[merchantKey(transaction.label)]?.tags.need;
    if (said) return said;
    const place = placeOf(transaction);
    if (!place || place === NOT_SPENDING) return "Not known";
    if (isSavingsCategory(plan, place.categoryId)) return "Saving";
    const names = getCategoryPath(plan, place.categoryId ?? "").map(({ name }) => name.trim());
    return NEED_WORDS.find(([words]) => names.some((name) => words.test(name)))?.[1] ?? "Not known";
  };
  const isDescribed = (transaction: Transaction) =>
    Boolean(log.tags?.own[transaction.id]?.path ?? log.tags?.shops[merchantKey(transaction.label)]);
  return { asCounted, placeOf, kindOf, needOf, isDescribed };
}

const toPlain = (text: string) => text.toLowerCase().replace(/['’]/g, "");
/** "coffees" finds "coffee". */
const toStem = (word: string) => (word.length > 3 ? word.replace(/(?:es|s)$/, "") : word);

export function answerQuery(
  plan: BudgetPlan, log: SpendingLog, query: Query, refs: Refs, today: string,
): Answer | { problem: string } {
  const { group = "none", show = group === "none" ? 20 : 40 } = query;
  const { asCounted, placeOf, kindOf, needOf, isDescribed } = createReader(plan, log);
  let text = query.text ?? "";
  let inside: ((place: Place) => boolean) | null = null;
  if (query.in) {
    const named = plan.categories.findLast(({ name }) => name.toLowerCase() === query.in!.trim().toLowerCase());
    const found = refs.find(query.in) ?? (named && { kind: "c" as const, id: named.id });
    if (found?.kind === "i") inside = (place) => place.itemId === found.id;
    else if (found?.kind === "c") {
      const ids = new Set(getSubtreeCategoryIds(plan.categories, found.id));
      inside = (place) => place.categoryId !== null && ids.has(place.categoryId);
    } else text = `${text} ${query.in}`;
  }
  const words = toPlain(text).split(/\s+/).filter(Boolean).map(toStem);

  const purchases: Transaction[] = [];
  /** Shops nobody has said anything about yet, which a question about kinds can miss. */
  const unclear = new Set<string>();
  let leftOut = 0;
  for (const line of log.transactions) {
    const transaction = asCounted(line);
    const { date, amount } = transaction;
    if ((query.from && date < query.from) || (query.to && date > query.to)) continue;
    if ((query.least !== undefined && amount < query.least) || (query.most !== undefined && amount > query.most)) continue;
    const place = placeOf(transaction);
    if (query.waiting && place !== null) continue;
    if (query.undescribed && isDescribed(transaction)) continue;
    if (place !== NOT_SPENDING && !isDescribed(transaction)) unclear.add(merchantKey(transaction.label));
    if (query.need && needOf(transaction) !== query.need) continue;
    if (inside && (place === null || place === NOT_SPENDING || !inside(place))) continue;
    if (words.length > 0) {
      const known = toPlain(
        [transaction.label, nameShop(log, transaction), transaction.category, transaction.note, ...kindOf(transaction),
          ...(place && place !== NOT_SPENDING ? [describePlace(plan, place)] : [])].join(" "),
      );
      if (!words.every((word) => known.includes(word))) continue;
    }
    if (place === NOT_SPENDING) leftOut += 1;
    else purchases.push(transaction);
  }

  // Averages go over the whole time that was looked at, not only when something was bought
  const dates = log.transactions.map(({ date }) => date).sort();
  const first = dates[0] ?? today;
  const latest = dates.at(-1) ?? today;
  const from = query.from && query.from > first ? query.from : first;
  const end = latest > today ? latest : today;
  const to = query.to && query.to < end ? query.to : end;
  const months = Math.max(1, ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) / DAYS_A_MONTH);
  const total = purchases.reduce((sum, { amount }) => sum + amount, 0);
  const answer: Answer = {
    group, count: purchases.length, total: round(total), perMonth: round(total / months), months: Math.round(months * 10) / 10,
    from, to, rows: [], notShown: 0, leftOut,
    ...(query.present && { title: query.present.title }),
  };
  if (unclear.size > 0 && (words.length > 0 || query.need || group === "need" || group === "kind" || group === "detail")) {
    answer.undescribed = unclear.size;
  }
  if (query.present?.as === "usual month") {
    const usual = getUsualMonth(purchases, first, today);
    if (!usual) return { problem: "There aren’t three full months of purchases yet, so nobody can say what’s usual. Show a breakdown instead." };
    answer.usual = usual;
  }

  if (group === "none") {
    const rows = [...purchases].sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date));
    answer.rows = rows.slice(0, show).map((transaction) => ({
      ref: refs.of("t", transaction.id), name: nameShop(log, transaction), total: round(transaction.amount), count: 1, perMonth: 0,
      detail: [transaction.date, describePlace(plan, placeOf(transaction)), transaction.note?.slice(0, 60)].filter(Boolean).join(", "),
    }));
    answer.notShown = Math.max(0, rows.length - show);
    return answer;
  }

  const nameOf = (transaction: Transaction): string => {
    switch (group) {
      case "month": return transaction.date.slice(0, 7);
      case "shop": return nameShop(log, transaction);
      case "place": return describePlace(plan, placeOf(transaction));
      case "category": {
        const place = placeOf(transaction);
        const top = place && place !== NOT_SPENDING ? getCategoryPath(plan, place.categoryId ?? "")[0]?.name ?? "No category" : null;
        return top ?? "Waiting to be sorted";
      }
      case "need": return needOf(transaction);
      case "detail": return kindOf(transaction).slice(0, 2).join(CATEGORY_SEPARATOR);
      default: return kindOf(transaction)[0];
    }
  };
  const groups = new Map<string, Transaction[]>();
  for (const transaction of purchases) {
    const name = nameOf(transaction);
    const list = groups.get(name);
    if (list) list.push(transaction);
    else groups.set(name, [transaction]);
  }
  const planned = group === "category" || group === "place" ? getPlanned(plan, group) : null;
  const rows = [...groups].map(([name, list]): Row => {
    const sum = list.reduce((so, { amount }) => so + amount, 0);
    const row: Row = { name, total: round(sum), count: list.length, perMonth: round(sum / months) };
    const budgeted = planned?.get(name);
    if (budgeted) row.planned = round(budgeted);
    if (group === "shop") {
      const [one] = list;
      const isKnown = isDescribed(one);
      row.ref = refs.of("h", name.toLowerCase());
      row.detail = [
        placeOf(one) === null ? "waiting" : `in ${describePlace(plan, placeOf(one))}`,
        isKnown ? `kind ${kindOf(one).join(CATEGORY_SEPARATOR)}` : one.category && `imported as ${one.category}`,
        one.label.trim() !== name && !isKnown && `bank says ${one.label.trim().slice(0, 40)}`,
      ].filter(Boolean).join(", ");
    }
    return row;
  });
  if (group === "month") rows.sort((a, b) => a.name.localeCompare(b.name));
  else rows.sort((a, b) => b.total - a.total);
  answer.rows = group === "month" ? rows.slice(-show) : rows.slice(0, show);
  answer.notShown = Math.max(0, rows.length - show);
  return answer;
}

/** Planned a month, by the names that a question groups by. */
function getPlanned(plan: BudgetPlan, group: "category" | "place"): Map<string, number> {
  const planned = new Map<string, number>();
  const add = (name: string, amount: number) => planned.set(name, (planned.get(name) ?? 0) + amount);
  for (const item of plan.budgetItems) {
    if (item.fromPay || isBalanceOnly(item)) continue;
    if (group === "place") add(describePlace(plan, { categoryId: item.categoryId, itemId: item.id } as Place), item.amount);
    else add(getCategoryPath(plan, item.categoryId ?? "")[0]?.name ?? "No category", item.amount);
  }
  return planned;
}

/** The same, in as few words as possible: this is what the model reads, again and again. */
export function toBriefAnswer({ rows, usual, title, undescribed, leftOut, notShown, group, ...rest }: Answer): Record<string, unknown> {
  return {
    ...rest,
    ...(title && { shownOnPlan: title }),
    ...(leftOut > 0 && { leftOutAsNotSpending: leftOut }),
    ...(undescribed ? { shopsWithoutAKind: undescribed, note: "This can miss shops without a kind. Describe those first, then ask again." } : {}),
    ...(usual && {
      usualByToday: { low: Math.round(usual.low[usual.today]), middle: Math.round(usual.middle[usual.today]), high: Math.round(usual.high[usual.today]) },
      usualWholeMonth: { low: Math.round(usual.low[usual.days]), middle: Math.round(usual.middle[usual.days]), high: Math.round(usual.high[usual.days]) },
      thisMonthSoFar: Math.round(usual.sofar.at(-1) ?? 0),
    }),
    columns: group === "none" ? "ref | shop | amount | date, place, note"
      : group === "shop" ? "ref | shop | total | purchases | place, kind"
      : group === "month" ? "month | total | purchases"
      : `${group} | total | a month | purchases | planned a month`,
    rows: rows.map(({ ref, name, total, count, perMonth, planned, detail }) =>
      (group === "none" ? [ref, name, total, detail]
        : group === "shop" ? [ref, name, total, count, detail]
        : group === "month" ? [name, total, count]
        : [name, total, perMonth, count, planned ?? ""]).join(" | ")),
    ...(notShown > 0 && { notShown }),
  };
}

const MOST_MOVES = 40;

/** Moves between own accounts, as short lines. The certain ones only as examples: they're linked all at once. */
export function describeMoves(plan: BudgetPlan, log: SpendingLog, refs: Refs): Record<string, unknown> {
  const { sure, unsure, unmarked, alone, linked } = findUntidyMoves(plan, log);
  const names = new Map([...Object.entries(log.accounts ?? {}), ...getOwnAccounts(plan).map(({ id, name }): [string, string] => [id, name])]);
  const line = (transaction: Transaction) =>
    [refs.of("t", transaction.id), transaction.date, transaction.amount < 0 ? `${round(-transaction.amount)} in` : `${round(transaction.amount)} out`,
      transaction.label.trim().slice(0, 50), transaction.account && names.get(transaction.account)].filter(Boolean).join(" | ");
  // Every month's card payment looks the same: one line for each shop is enough to mark them all
  const byShop = Map.groupBy(unmarked, ({ label }) => merchantKey(label));
  return {
    linkedAlready: linked,
    fitForSure: { count: sure.length, examples: sure.slice(0, 5).map(([one, other]) => `${line(one)} with ${line(other)}`) },
    couldBeMoves: unsure.slice(0, MOST_MOVES).map(({ transaction, others }) => `${line(transaction)}. Other side may be: ${others.map(line).join("; ")}`),
    lookLikeMovesNotMarked: [...byShop.values()].slice(0, MOST_MOVES).map((list) =>
      `${refs.of("h", nameShop(log, list[0]).toLowerCase())} | ${nameShop(log, list[0]).slice(0, 50)} | ${list.length} times | ${round(list.reduce((sum, { amount }) => sum + amount, 0))}`),
    markedWithoutOtherSide: alone,
  };
}
