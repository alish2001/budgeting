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
import type { BookQuery, FoundMoves, MoveLine } from "@/lib/assistant/books";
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
  return `${describePlan(plan, refs, page, today)}\n${describePurchases(summarizeLog(plan, log))}`;
}

/** The same without the purchases, which can be far too many to have here. */
export function describePlan(plan: BudgetPlan, refs: Refs, page: string, today: string): string {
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

  return lines.join("\n");
}

/** What the assistant knows about purchases before it asks. */
export interface PurchaseSummary {
  count: number;
  first: string;
  last: string;
  waiting: number;
  shops: number;
  described: number;
  /** In use, the most common first. */
  kinds: string[];
}

export function summarizeLog(plan: BudgetPlan, log: SpendingLog): PurchaseSummary {
  const { transactions } = log;
  const resolve = createResolver(plan, log);
  const dates = transactions.map(({ date }) => date).sort();
  const shops = new Set(transactions.filter(({ target }) => resolve(target) !== NOT_SPENDING).map(({ label }) => merchantKey(label)));
  return {
    count: transactions.length, first: dates[0] ?? "", last: dates.at(-1) ?? "",
    waiting: transactions.filter(({ target }) => resolve(target) === null).length,
    shops: shops.size, described: [...shops].filter((key) => log.tags?.shops[key]).length, kinds: listKinds(log),
  };
}

export function describePurchases({ count, first, last, waiting, shops, described, kinds }: PurchaseSummary): string {
  if (count === 0) return "Purchases: none yet";
  return `Purchases: ${count} from ${first} to ${last}, ${waiting} not sorted into the plan
Shops: ${shops}, ${described} described${described > 0 ? `. Kinds in use: ${kinds.slice(0, 40).join(", ")}` : ""}`;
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
  if (!place) return WAITING;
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
  /** A purchase, or a shop by its name in lower case. */
  id?: string;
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

/** Everything a question can ask of a place in the plan. */
export function readPlace(plan: BudgetPlan, place: Place) {
  const names = getCategoryPath(plan, place.categoryId ?? "").map(({ name }) => name);
  const name = describePlace(plan, place);
  const path = name.split(CATEGORY_SEPARATOR);
  const kind = NEED_WORDS.some(([words]) => words.test(path[0])) ? path.slice(1) : path;
  return {
    name,
    top: names[0] ?? "No category",
    /** What bought there is, going by where it's planned. */
    kind: kind.length > 0 ? kind : undefined,
    need: isSavingsCategory(plan, place.categoryId) ? "Saving"
      : NEED_WORDS.find(([words]) => names.some((category) => words.test(category.trim())))?.[1],
  };
}

export const NOT_DESCRIBED = "Not described";
export const NOT_KNOWN = "Not known";
export const WAITING = "Waiting to be sorted";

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
  const readPlaceOf = (transaction: Transaction) => {
    const place = placeOf(transaction);
    return place && place !== NOT_SPENDING ? readPlace(plan, place) : null;
  };
  const kindOf = (transaction: Transaction): string[] =>
    log.tags?.own[transaction.id]?.path ?? log.tags?.shops[merchantKey(transaction.label)]?.path ?? readPlaceOf(transaction)?.kind
      ?? transaction.category?.split(CATEGORY_SEPARATOR) ?? [NOT_DESCRIBED];
  const needOf = (transaction: Transaction): string =>
    log.tags?.own[transaction.id]?.tags?.need ?? log.tags?.shops[merchantKey(transaction.label)]?.tags.need ?? readPlaceOf(transaction)?.need ?? NOT_KNOWN;
  const topOf = (transaction: Transaction): string => readPlaceOf(transaction)?.top ?? WAITING;
  const isDescribed = (transaction: Transaction) =>
    Boolean(log.tags?.own[transaction.id]?.path ?? log.tags?.shops[merchantKey(transaction.label)]);
  return { asCounted, placeOf, kindOf, needOf, topOf, isDescribed };
}

const toPlain = (text: string) => text.toLowerCase().replace(/['’]/g, "");
/** "coffees" finds "coffee". */
const toStem = (word: string) => (word.length > 3 ? word.replace(/(?:es|s)$/, "") : word);

/** Every one of these has to be in what's known about a purchase. */
export const toWords = (text = "") => toPlain(text).split(/\s+/).filter(Boolean).map(toStem);

export const usualShow = (group: Answer["group"]) => (group === "none" ? 20 : 40);

/** A place by reference or name, as an id. Any other word is searched for. */
export function toBookQuery(plan: BudgetPlan, { in: said, ...query }: Query, refs: Refs): BookQuery {
  if (!said) return query;
  const named = plan.categories.findLast(({ name }) => name.toLowerCase() === said.trim().toLowerCase());
  const found = refs.find(said) ?? (named && { kind: "c" as const, id: named.id });
  if (found?.kind === "i") return { ...query, in: { item: found.id } };
  if (found?.kind === "c") return { ...query, in: { category: found.id } };
  return { ...query, text: `${query.text ?? ""} ${said}` };
}

/** Gives every row a name the model can use. */
export const withRefs = (answer: Answer, refs: Refs): Answer => ({
  ...answer,
  rows: answer.rows.map((row) => (row.id ? { ...row, ref: refs.of(answer.group === "none" ? "t" : "h", row.id) } : row)),
});

/** Averages go over the whole time that was looked at, not only when something was bought. */
export function getSpan({ from, to }: Pick<BookQuery, "from" | "to">, first: string, last: string, today: string) {
  const start = from && from > first ? from : first;
  const latest = last > today ? last : today;
  const end = to && to < latest ? to : latest;
  return { from: start, to: end, months: Math.max(1, ((Date.parse(end) - Date.parse(start)) / 86_400_000 + 1) / DAYS_A_MONTH) };
}

export const TOO_SHORT = "There aren’t three full months of purchases yet, so nobody can say what’s usual. Show a breakdown instead.";
/** A question where shops without a kind could be missing. */
export const minds = ({ group, need }: BookQuery, words: string[]) =>
  words.length > 0 || need !== undefined || group === "need" || group === "kind" || group === "detail";

export function answerQuery(
  plan: BudgetPlan, log: SpendingLog, query: Query, refs: Refs, today: string,
): Answer | { problem: string } {
  const answer = findAnswer(plan, log, toBookQuery(plan, query, refs), today);
  return "problem" in answer ? answer : withRefs(answer, refs);
}

/** From a list in memory. `src/backend/purchases/look.ts` says the same in SQL: change them together. */
export function findAnswer(plan: BudgetPlan, log: SpendingLog, query: BookQuery, today: string): Answer | { problem: string } {
  const { group = "none", show = usualShow(group), skip = 0 } = query;
  const { asCounted, placeOf, kindOf, needOf, topOf, isDescribed } = createReader(plan, log);
  const words = toWords(query.text);
  const categories = query.in && "category" in query.in ? new Set(getSubtreeCategoryIds(plan.categories, query.in.category)) : null;
  const item = query.in && "item" in query.in ? query.in.item : null;
  const inside = query.in && ((place: Place) => (categories ? place.categoryId !== null && categories.has(place.categoryId) : place.itemId === item));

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

  const dates = log.transactions.map(({ date }) => date).sort();
  const first = dates[0] ?? today;
  const { from, to, months } = getSpan(query, first, dates.at(-1) ?? today, today);
  const total = purchases.reduce((sum, { amount }) => sum + amount, 0);
  const answer: Answer = {
    group, count: purchases.length, total: round(total), perMonth: round(total / months), months: Math.round(months * 10) / 10,
    from, to, rows: [], notShown: 0, leftOut,
    ...(query.present && { title: query.present.title }),
  };
  if (unclear.size > 0 && minds(query, words)) answer.undescribed = unclear.size;
  if (query.present?.as === "usual month") {
    const usual = getUsualMonth(purchases, first, today);
    if (!usual) return { problem: TOO_SHORT };
    answer.usual = usual;
  }

  if (group === "none") {
    const rows = [...purchases].sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date));
    answer.rows = rows.slice(skip, skip + show).map((transaction) => ({
      id: transaction.id, name: nameShop(log, transaction), total: round(transaction.amount), count: 1, perMonth: 0,
      detail: [transaction.date, describePlace(plan, placeOf(transaction)), transaction.note?.slice(0, 60)].filter(Boolean).join(", "),
    }));
    answer.notShown = Math.max(0, rows.length - skip - show);
    return answer;
  }

  const nameOf = (transaction: Transaction): string => {
    switch (group) {
      case "month": return transaction.date.slice(0, 7);
      case "shop": return nameShop(log, transaction);
      case "place": return describePlace(plan, placeOf(transaction));
      case "category": return topOf(transaction);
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
      row.id = name.toLowerCase();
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
  // The latest months, in order
  answer.rows = group === "month" ? rows.slice(Math.max(0, rows.length - skip - show), rows.length - skip) : rows.slice(skip, skip + show);
  answer.notShown = Math.max(0, rows.length - skip - show);
  return answer;
}

/** Planned a month, by the names that a question groups by. */
export function getPlanned(plan: BudgetPlan, group: "category" | "place"): Map<string, number> {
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

/** Moves between own accounts, in short. The certain ones only as examples: they're linked all at once. */
export function findMoves(plan: BudgetPlan, log: SpendingLog): FoundMoves {
  const { sure, unsure, unmarked, alone, linked } = findUntidyMoves(plan, log);
  const names = new Map([...Object.entries(log.accounts ?? {}), ...getOwnAccounts(plan).map(({ id, name }): [string, string] => [id, name])]);
  const toLine = ({ id, date, label, amount, account }: Transaction): MoveLine => {
    const name = account && names.get(account);
    return { id, date, label, amount, ...(name && { account: name }) };
  };
  const byShop = Map.groupBy(unmarked, ({ label }) => merchantKey(label));
  return {
    linked, alone,
    sure: { count: sure.length, examples: sure.slice(0, 5).map(([one, other]) => [toLine(one), toLine(other)]) },
    unsure: unsure.slice(0, MOST_MOVES).map(({ transaction, others }) => ({ line: toLine(transaction), others: others.map(toLine) })),
    unmarked: [...byShop.values()].slice(0, MOST_MOVES).map((list) =>
      ({ shop: nameShop(log, list[0]), count: list.length, total: round(list.reduce((sum, { amount }) => sum + amount, 0)) })),
  };
}

/** For the model, as short lines. */
export function toBriefMoves({ sure, unsure, unmarked, alone, linked }: FoundMoves, refs: Refs): Record<string, unknown> {
  const line = ({ id, date, amount, label, account }: MoveLine) =>
    [refs.of("t", id), date, amount < 0 ? `${round(-amount)} in` : `${round(amount)} out`, label.trim().slice(0, 50), account].filter(Boolean).join(" | ");
  return {
    linkedAlready: linked,
    fitForSure: { count: sure.count, examples: sure.examples.map(([one, other]) => `${line(one)} with ${line(other)}`) },
    couldBeMoves: unsure.map((move) => `${line(move.line)}. Other side may be: ${move.others.map(line).join("; ")}`),
    lookLikeMovesNotMarked: unmarked.map(({ shop, count, total }) => `${refs.of("h", shop.toLowerCase())} | ${shop.slice(0, 50)} | ${count} times | ${total}`),
    markedWithoutOtherSide: alone,
  };
}

export const describeMoves = (plan: BudgetPlan, log: SpendingLog, refs: Refs) => toBriefMoves(findMoves(plan, log), refs);
