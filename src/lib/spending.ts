import type { BudgetPlan } from "@/types/budget";
import type { ImportedData, ImportedTransaction } from "@/lib/account-import";
import type { BankRow } from "@/lib/bank-csv";
import {
  createId,
  getCategoryPath,
  getTopLevelCategories,
  isBalanceOnly,
  isSavingsCategory,
  isTransferCategory,
} from "@/lib/budget-plan";
import { isRecord } from "@/lib/budget-normalize";
import { dropLoneLinks, getDebtPayments, linkNewTransfers } from "@/lib/transfers";
import { mergeTags, normalizeTags, type SpendingTags } from "@/lib/spending-tags";

/**
 * What was actually spent. It's kept on the device and in backups, but apart
 * from the plan, so it can't end up in a share link.
 */
export const SPENDING_STORAGE_KEY = "oversight-spending-v1";

/** Pay, refunds nobody sorted and whatever was left out: real, but not spending. */
export const NOT_SPENDING = "skip";

/**
 * Money moving between the person's own accounts, such as a card payment. Never spending,
 * or the payment would count on top of the purchases it pays for. `transfer:<account id>`
 * also says which account is on the other side, for when that side isn't here itself.
 */
export const TRANSFER = "transfer";
export const transferWith = (accountId: string) => `${TRANSFER}:${accountId}`;
export const isTransferTarget = (target: string | undefined): target is string =>
  target === TRANSFER || (target?.startsWith(`${TRANSFER}:`) ?? false);
/** The account a transfer target names, if it does. */
export const getTransferAccount = (target: string | undefined): string | undefined =>
  isTransferTarget(target) ? target.slice(TRANSFER.length + 1) || undefined : undefined;

export interface Transaction {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  label: string;
  /** Positive is money spent, negative is money back. */
  amount: number;
  /** A plan item, a category, a transfer or NOT_SPENDING. Unset until it's sorted. */
  target?: string;
  /** What the app it was imported from calls it, such as "Food › Groceries". */
  category?: string;
  note?: string;
  /** The account it's a line on, when the source says. */
  account?: string;
  /** Shared by the lines of one move, such as a card payment leaving one account and reaching another. */
  link?: string;
}

export interface SpendingLog {
  transactions: Transaction[];
  /** Where each merchant's purchases go, by merchant key, or an imported category's, by category key. */
  rules: Record<string, string>;
  /** Names of targets. Opening a saved plan gives everything new ids. */
  names: Record<string, string[]>;
  /** What the accounts above are called, by id. */
  accounts?: Record<string, string>;
  /** What an AI said about them. */
  tags?: SpendingTags;
}

export const EMPTY_SPENDING: SpendingLog = { transactions: [], rules: {}, names: {} };

export function normalizeSpending(value: unknown): SpendingLog {
  if (!isRecord(value) || !Array.isArray(value.transactions)) return EMPTY_SPENDING;
  const transactions = value.transactions.filter(
    (raw): raw is Transaction =>
      isRecord(raw) &&
      typeof raw.id === "string" &&
      typeof raw.date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw.date) &&
      typeof raw.label === "string" &&
      typeof raw.amount === "number" &&
      Number.isFinite(raw.amount) &&
      (raw.target === undefined || typeof raw.target === "string") &&
      (raw.category === undefined || typeof raw.category === "string") &&
      [raw.note, raw.account, raw.link].every((text) => text === undefined || typeof text === "string"),
  );
  const entries = (raw: unknown) => (isRecord(raw) ? Object.entries(raw) : []);
  const tags = normalizeTags(value.tags);
  const accounts = entries(value.accounts).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return {
    ...(tags && { tags }),
    ...(accounts.length > 0 && { accounts: Object.fromEntries(accounts) }),
    transactions,
    rules: Object.fromEntries(
      entries(value.rules).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    ),
    names: Object.fromEntries(
      entries(value.names).filter(
        (entry): entry is [string, string[]] =>
          Array.isArray(entry[1]) && entry[1].every((name) => typeof name === "string"),
      ),
    ),
  };
}

// ---------------------------------------------------------------------------
// Merchants
// ---------------------------------------------------------------------------

const PREFIXES =
  /^(?:(?:pos|interac|contactless|visa debit|debit card|point of sale|retail|purchase|pre-?authorized|online|sq ?\*|tst ?\*|paypal ?\*|sp ?\*)[\s-]+|(?:sq|tst|paypal|sp) ?\*)+/i;

/** The same shop, whatever the branch: "LOBLAWS #1029 TORONTO" is "loblaws toronto". */
export function merchantKey(label: string): string {
  const isTransfer = /transfer|\btfr\b|virement/i.test(label);
  const words = label
    .replace(PREFIXES, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\.(?:com|ca)\b/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !/\d/.test(word));
  // Transfers share their first words, and who they went to is what matters.
  const key = (isTransfer ? words : words.slice(0, 2)).join(" ");
  return key || label.trim().toLowerCase();
}

const CARD_PAYMENT =
  /payment\W+(?:received\W+)?thank you|paiement\W+merci|(?:credit card|visa|master ?card|amex|c\/c)\W+(?:bill )?(?:payment|pymt|pmt)|payment to (?:visa|master ?card|amex)|\btfr-to c\/c\b/i;

/** What a bank calls a card payment. */
export const isCardPayment = (label: string) => CARD_PAYMENT.test(label);

/** A kind of shop, and what people tend to call it in a plan. */
const KINDS: [merchant: RegExp, planned: RegExp][] = [
  [/loblaw|no ?frills|sobeys|\bmetro\b(?! ?(?:pcs|transit))|freshco|farm boy|food basics|superstore|save.?on|safeway|t&t|provigo|\biga\b|\bmaxi\b|longo|whole foods|trader joe|kroger|instacart|supermarket|grocer/i, /grocer|^food$/i],
  [/uber ?\*? ?eats|doordash|skip ?the ?dishes|tim hortons|mcdonald|starbucks|subway|a&w|wendy|burger|pizza|sushi|shawarma|restaurant|\bresto|cafe|café|coffee|bakery|\bbar\b|\bpub\b|grill|chipotle/i, /dining|restaurant|eating|take ?-?out|coffee|^food$/i],
  [/petro.?can|\besso\b|\bshell\b|ultramar|husky|chevron|circle k|gas (?:bar|station)/i, /\bgas\b|fuel|\bcar\b|auto/i],
  [/presto|\bttc\b|\bstm\b|translink|oc transpo|go transit|\buber\b|\blyft\b|\btaxi\b|\bmta\b/i, /transit|transport|commut|uber|taxi/i],
  [/netflix|spotify|disney ?\+?|crave|prime video|youtube|apple.?com|icloud|openai|anthropic|patreon|audible/i, /subscription|stream|entertain/i],
  [/rogers|\bbell\b|telus|\bfido\b|koodo|freedom mobile|virgin plus|\bfizz\b|public mobile|t-?mobile|verizon/i, /phone|mobile|\bcell/i],
  [/hydro|enbridge|toronto util|utilit|electric/i, /utilit|hydro|electric/i],
  [/shoppers drug|pharma|rexall|jean coutu|dental|dentist|clinic|optical/i, /health|pharm|medic|dent/i],
  [/air canada|westjet|porter air|\bvia rail\b|airbnb|booking\.?com|expedia|hotel|enterprise rent|rent.a.car|\bhertz\b/i, /travel|vacation|trip/i],
  [/goodlife|\bgym\b|fitness|yoga|equinox/i, /gym|fitness|health/i],
  [/\blcbo\b|beer store|\bsaq\b|liquor/i, /alcohol|drinks|liquor/i],
];

/** Where a purchase probably belongs, going by the names in the plan. */
export function guessTarget(plan: BudgetPlan, label: string): string | undefined {
  const text = label.replace(PREFIXES, "");
  const words = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const items = plan.budgetItems.filter((item) => !item.fromPay);
  const isRental = /rent.a.car|car rental/i.test(text);

  const named = items.find((item) => {
    const wanted = item.label.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return (
      wanted.some((word) => word.length > 3) &&
      wanted.every((word) => words.has(word)) &&
      !(isRental && /^rent$/i.test(item.label))
    );
  });
  if (named) return named.id;

  for (const [merchant, planned] of KINDS) {
    if (!merchant.test(text)) continue;
    const match =
      items.find((item) => planned.test(item.label)) ??
      plan.categories.find((category) => planned.test(category.name));
    if (match) return match.id;
  }
  return undefined;
}

export const plainName = (name: string) =>
  name.toLowerCase().replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");

/** The place in the plan that goes by the same name as an imported category, or a similar one. */
export function matchCategory(plan: BudgetPlan, path: string[]): string | undefined {
  const items = plan.budgetItems.filter((item) => !item.fromPay && !isBalanceOnly(item));
  for (const name of [...path].reverse()) {
    const wanted = plainName(name);
    if (!wanted) continue;
    const match =
      items.find((item) => plainName(item.label) === wanted) ??
      plan.categories.find((category) => plainName(category.name) === wanted);
    if (match) return match.id;
  }
  const name = path[path.length - 1] ?? "";
  for (const [, planned] of KINDS) {
    if (!planned.test(name)) continue;
    const match =
      items.find((item) => planned.test(item.label)) ??
      plan.categories.find((category) => planned.test(category.name));
    if (match) return match.id;
  }
  return undefined;
}

/**
 * Purchases in an imported category go to this target from now on, and so do
 * the ones already here, unless they were given an item of their own.
 */
export function sendCategoryTo(
  log: SpendingLog,
  plan: BudgetPlan,
  path: string[],
  target: string,
): SpendingLog {
  const category = path.join(CATEGORY_SEPARATOR);
  const before = log.rules[categoryKey(category)];
  const resolve = createResolver(plan, log);
  const isWaiting = (transaction: Transaction) => {
    if (transaction.target !== undefined && transaction.target === before) return true;
    const place = resolve(transaction.target);
    return place === null || (place !== NOT_SPENDING && place.itemId === null);
  };
  return {
    ...log,
    transactions: log.transactions.map((transaction) =>
      transaction.category === category && isWaiting(transaction)
        ? { ...transaction, target }
        : transaction,
    ),
    rules: { ...log.rules, [categoryKey(category)]: target },
    names: withName(log, plan, target),
  };
}

export const CATEGORY_SEPARATOR = " › ";
/** Can't clash with a merchant key, which has no colon after a word. */
export const categoryKey = (category: string) => `category:${category.toLowerCase()}`;

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export interface Place {
  itemId: string | null;
  categoryId: string | null;
}

function namesOf(plan: BudgetPlan, target: string): string[] | null {
  const item = plan.budgetItems.find((candidate) => candidate.id === target);
  const path = getCategoryPath(plan, item ? (item.categoryId ?? "") : target).map(
    (category) => category.name,
  );
  if (item) return [...path, item.label];
  return path.length > 0 ? path : null;
}

function placeOf(plan: BudgetPlan, target: string): Place | null {
  const item = plan.budgetItems.find((candidate) => candidate.id === target && !candidate.fromPay);
  if (item) return { itemId: item.id, categoryId: item.categoryId };
  return plan.categories.some((category) => category.id === target)
    ? { itemId: null, categoryId: target }
    : null;
}

/**
 * Looks targets up in the plan that's open now, by id and then by name. This alone decides
 * what counts: NOT_SPENDING covers transfers too, by target or by a transfer category. The
 * one exception is a transfer that `getDebtPayments` finds a planned payment for.
 */
export function createResolver(plan: BudgetPlan, log: SpendingLog) {
  const known = new Map<string, Place | null | typeof NOT_SPENDING>();
  let byName: Map<string, string> | null = null;

  const findByName = (names: string[]): Place | null => {
    if (!byName) {
      byName = new Map();
      for (const { id } of [...plan.budgetItems, ...plan.categories]) {
        const path = namesOf(plan, id)?.join("\n").toLowerCase();
        if (path && !byName.has(path)) byName.set(path, id);
      }
    }
    // An item that's gone still belongs to its category.
    for (let length = names.length; length > 0; length -= 1) {
      const id = byName.get(names.slice(0, length).join("\n").toLowerCase());
      const place = id ? placeOf(plan, id) : null;
      if (place) return place;
    }
    return null;
  };

  return (target: string | undefined): Place | null | typeof NOT_SPENDING => {
    if (target === undefined) return null;
    if (target === NOT_SPENDING || isTransferTarget(target)) return NOT_SPENDING;
    let place = known.get(target);
    if (place === undefined) {
      place = placeOf(plan, target) ?? findByName(log.names[target] ?? []);
      if (place && isTransferCategory(plan, place.categoryId)) place = NOT_SPENDING;
      known.set(target, place);
    }
    return place;
  };
}

export function withName(log: SpendingLog, plan: BudgetPlan, target: string): SpendingLog["names"] {
  const names = target === NOT_SPENDING ? null : namesOf(plan, target);
  return names ? { ...log.names, [target]: names } : log.names;
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

/** What sorting a purchase takes along with it. */
export type SortScope = "one" | "merchant" | "category";

export interface ImportResult {
  log: SpendingLog;
  added: Transaction[];
  /** Already in the log, so left out. */
  duplicates: number;
}

/** Imported from an app, whose ids carry a prefix, or from a connected bank, which knows the account. Rows from files and typed ones have neither. */
const isFromApp = ({ id, account }: Transaction) => id.includes(":") || account !== undefined;

/** Banks and apps can date the same purchase a few days apart. */
const MAX_DAYS_APART = 3;
const dayNumber = (date: string) => Date.parse(date) / 86_400_000;

function isSameShop(a: string, b: string): boolean {
  const words = new Set(merchantKey(a).split(" ").filter((word) => word.length > 2));
  return merchantKey(b).split(" ").some((word) => words.has(word));
}

/**
 * Pairs rows with the same purchases from another source, where the shop's name
 * and the date may differ. Each purchase is used once, so two coffees stay two.
 */
export function findTwins(rows: BankRow[], known: Transaction[]): Map<BankRow, Transaction> {
  const byAmount = new Map<number, Transaction[]>();
  for (const transaction of known) {
    const cents = toCents(transaction.amount);
    const list = byAmount.get(cents);
    if (list) list.push(transaction);
    else byAmount.set(cents, [transaction]);
  }
  const twins = new Map<BankRow, Transaction>();
  const passes: ((row: BankRow, other: Transaction) => boolean)[] = [
    (row, other) => row.date === other.date && isSameShop(row.label, other.label),
    (row, other) => row.date === other.date,
    (row, other) =>
      Math.abs(dayNumber(row.date) - dayNumber(other.date)) <= MAX_DAYS_APART &&
      isSameShop(row.label, other.label),
  ];
  // The surest matches first, for every row, so a loose one can't take their place.
  for (const isTwin of passes) {
    for (const row of rows) {
      if (twins.has(row)) continue;
      const list = byAmount.get(toCents(row.amount)) ?? [];
      const index = list.findIndex((other) => isTwin(row, other));
      if (index !== -1) twins.set(row, list.splice(index, 1)[0]);
    }
  }
  return twins;
}

function chooseTarget(plan: BudgetPlan, log: SpendingLog, row: BankRow): string | undefined {
  const rule = log.rules[merchantKey(row.label)];
  if (rule) return rule;
  if (CARD_PAYMENT.test(row.label)) return TRANSFER;
  if (row.amount < 0) return NOT_SPENDING;
  return guessTarget(plan, row.label);
}

/** Add rows from a bank file. Overlapping files don't count anything twice. */
export function addRows(
  log: SpendingLog,
  plan: BudgetPlan,
  rows: BankRow[],
  /** Typed in by hand, the same coffee twice is two coffees. */
  { allowRepeats = false } = {},
): ImportResult {
  const keyOf = (row: BankRow) => `${row.date}|${row.amount}|${row.label}`;
  const existing = new Map<string, number>();
  for (const transaction of log.transactions) {
    if (!isFromApp(transaction)) existing.set(keyOf(transaction), (existing.get(keyOf(transaction)) ?? 0) + 1);
  }

  const twins = allowRepeats ? null : findTwins(rows, log.transactions.filter(isFromApp));

  let names = log.names;
  let duplicates = 0;
  const added: Transaction[] = [];
  for (const row of rows) {
    // Two coffees on one day are both real; only as many as are here already are repeats.
    if (twins?.has(row)) {
      duplicates += 1;
      continue;
    }
    const seen = existing.get(keyOf(row)) ?? 0;
    if (seen > 0 && !allowRepeats) {
      existing.set(keyOf(row), seen - 1);
      duplicates += 1;
      continue;
    }
    const target = chooseTarget(plan, log, row);
    if (target) names = withName({ ...log, names }, plan, target);
    added.push({ id: createId(), date: row.date, label: row.label, amount: row.amount, target });
  }
  return { log: { ...log, names, transactions: [...log.transactions, ...added] }, added, duplicates };
}

export function chooseImportedTarget(
  plan: BudgetPlan,
  log: SpendingLog,
  row: ImportedTransaction,
  category: string | undefined,
): string | undefined {
  const rule = log.rules[merchantKey(row.label)];
  if (rule) return rule;
  const usual = category && log.rules[categoryKey(category)];
  if (usual) return usual;
  if (row.kind !== "spending") return row.kind === "excluded" ? TRANSFER : NOT_SPENDING;
  if (row.category) return matchCategory(plan, row.category);
  // Uncategorized there is uncategorized here, rather than a guess from the shop's name.
  if (CARD_PAYMENT.test(row.label)) return TRANSFER;
  return row.amount < 0 ? NOT_SPENDING : undefined;
}

/**
 * Bring a source's purchases up to date: new ones come in, changed ones change,
 * and ones deleted there go. What was sorted here stays sorted.
 */
export function syncTransactions(
  log: SpendingLog,
  plan: BudgetPlan,
  { transactions: rows, transactionPrefix, since, until, accountNames }: Pick<
    ImportedData,
    "transactions" | "transactionPrefix" | "since" | "until" | "accountNames"
  >,
): SpendingLog {
  const resolve = createResolver(plan, log);
  const isOurs = ({ id }: Transaction) => id.startsWith(transactionPrefix);
  const byId = new Map(log.transactions.filter(isOurs).map((entry) => [entry.id, entry]));
  // The same purchase may be here already, from a bank file or typed in.
  const twins = findTwins(
    rows.filter(({ id }) => !byId.has(id)),
    log.transactions.filter((entry) => !isOurs(entry)),
  );

  let names = log.names;
  const replaced = new Set<string>();
  const own = { ...log.tags?.own };
  const synced = rows.map((row): Transaction => {
    const known = byId.get(row.id) ?? twins.get(row);
    if (known) replaced.add(known.id);
    // A typed purchase takes the source's id, and what was said about it comes along.
    if (known && known.id !== row.id && own[known.id]) {
      own[row.id] = own[known.id];
      delete own[known.id];
    }
    const category = row.category?.join(CATEGORY_SEPARATOR);
    const isMoved = known?.category !== undefined && known.category !== category;
    // Grouped with its other side there, or left out before transfers had a name here.
    const isNamed = row.kind === "excluded" && (known?.target === NOT_SPENDING || (row.link !== undefined && !known?.link));
    const kept = !isMoved && !isNamed && known && resolve(known.target) !== null ? known.target : undefined;
    const link = row.link ?? known?.link;
    const target = kept ?? chooseImportedTarget(plan, log, row, category);
    if (target && target !== NOT_SPENDING && !names[target]) {
      names = withName({ ...log, names }, plan, target);
    }
    return {
      id: row.id,
      date: row.date,
      label: row.label,
      amount: row.amount,
      ...(target ? { target } : {}),
      ...(category ? { category } : {}),
      ...(known?.note ? { note: known.note } : {}),
      ...(row.account ? { account: row.account } : {}),
      ...(link ? { link } : {}),
    };
  });

  const others = log.transactions.filter(
    ({ id, date }) =>
      !replaced.has(id) && !(id.startsWith(transactionPrefix) && date >= since && date <= until),
  );
  const accounts = { ...log.accounts, ...accountNames };
  const next: SpendingLog = {
    ...log,
    names,
    ...(log.tags && { tags: { ...log.tags, own } }),
    ...(Object.keys(accounts).length > 0 && { accounts }),
    transactions: [...others, ...synced],
  };
  // One that was here with its account has been looked at, so a pair taken apart stays apart.
  const seen = new Set(log.transactions.filter(({ account }) => account).map(({ id }) => id));
  return linkNewTransfers(next, (id) => !seen.has(id));
}

/** Sort one purchase, or everything from the same merchant and whatever comes later. */
export function sortTransaction(
  log: SpendingLog,
  plan: BudgetPlan,
  id: string,
  target: string,
  scope: SortScope,
): SpendingLog {
  const chosen = log.transactions.find((transaction) => transaction.id === id);
  if (!chosen) return log;
  const isCategory = scope === "category" && chosen.category !== undefined;
  const key = isCategory ? categoryKey(chosen.category!) : merchantKey(chosen.label);
  const resolve = createResolver(plan, log);
  const isIncluded = (transaction: Transaction) =>
    transaction.id === id ||
    (isCategory
      ? // What's waiting or was beside it: a shop sorted by hand stays where it was put.
        transaction.category === chosen.category &&
        (resolve(transaction.target) === null || transaction.target === chosen.target)
      : scope === "merchant" && merchantKey(transaction.label) === key);
  const sorted = { ...log, names: withName(log, plan, target) };
  // Half of a move can't be spending, so counting one side takes the two apart.
  const isMove = createResolver(plan, sorted)(target) === NOT_SPENDING && target !== NOT_SPENDING;
  return {
    ...sorted,
    transactions: dropLoneLinks(
      log.transactions.map((transaction) => {
        if (!isIncluded(transaction)) return transaction;
        const { link, ...rest } = transaction;
        return { ...rest, target, ...(isMove && link && { link }) };
      }),
      log.transactions,
    ),
    rules: scope !== "one" ? { ...log.rules, [key]: target } : log.rules,
  };
}

/** Restore a log from a backup, keeping whatever has been added since. */
export function mergeSpending(
  restored: SpendingLog = EMPTY_SPENDING,
  current: SpendingLog = EMPTY_SPENDING,
): SpendingLog {
  const keyOf = ({ date, amount, label }: Transaction) => `${date}|${amount}|${label}`;
  const matches = new Map<string, number>();
  for (const transaction of restored.transactions) {
    matches.set(keyOf(transaction), (matches.get(keyOf(transaction)) ?? 0) + 1);
  }
  const ids = new Set(restored.transactions.map(({ id }) => id));
  const extra = current.transactions.filter((transaction) => {
    const left = matches.get(keyOf(transaction)) ?? 0;
    matches.set(keyOf(transaction), left - 1);
    return left <= 0 && !ids.has(transaction.id);
  });
  const tags = mergeTags(restored.tags, current.tags);
  return {
    ...(tags && { tags }),
    transactions: [...restored.transactions, ...extra],
    rules: { ...current.rules, ...restored.rules },
    names: { ...current.names, ...restored.names },
    ...((current.accounts ?? restored.accounts) && { accounts: { ...current.accounts, ...restored.accounts } }),
  };
}

export function removeTransactions(log: SpendingLog, ids: Set<string>): SpendingLog {
  return { ...log, transactions: dropLoneLinks(log.transactions.filter(({ id }) => !ids.has(id)), log.transactions) };
}

// ---------------------------------------------------------------------------
// A stretch of time, planned against actual
// ---------------------------------------------------------------------------

export interface SpendingLine {
  id: string;
  label: string;
  planned: number;
  actual: number;
}

export interface SpendingGroup extends SpendingLine {
  /** Null for plan items that aren't in a category. */
  categoryId: string | null;
  isSaving: boolean;
  lines: SpendingLine[];
  transactions: Transaction[];
}

/** Inclusive days, as YYYY-MM-DD. */
export interface DaySpan {
  since: string;
  until: string;
}

export interface MonthSummary {
  planned: number;
  spent: number;
  groups: SpendingGroup[];
  /** Purchases still to be sorted, largest first: one entry per imported category, or per merchant without one. */
  unsorted: {
    key: string;
    label: string;
    scope: SortScope;
    total: number;
    transactions: Transaction[];
  }[];
  /** Moves between the person's own accounts, both sides included, but not payments the plan has a debt for. */
  transfers: Transaction[];
  /** Pay and whatever else isn't spending. */
  notSpending: Transaction[];
  /** Spent up to the end of each day; the first entry is before the first one. */
  byDay: number[];
}

const toCents = (amount: number) => Math.round(amount * 100);
const NO_CATEGORY = "unassigned";

const daysIn = (month: string) => {
  const [year, number] = month.split("-").map(Number);
  return new Date(year, number, 0).getDate();
};

/** How many months of the plan a span covers. Part of a month counts for its share of days. */
export function countMonths({ since, until }: DaySpan): number {
  let months = 0;
  for (let month = since.slice(0, 7); month <= until.slice(0, 7); ) {
    const days = daysIn(month);
    const first = month === since.slice(0, 7) ? Number(since.slice(8)) : 1;
    const last = month === until.slice(0, 7) ? Number(until.slice(8)) : days;
    months += Math.max(0, last - first + 1) / days;
    const [year, number] = month.split("-").map(Number);
    month = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
  }
  return months;
}

export function summarizeMonth(plan: BudgetPlan, log: SpendingLog, month: string): MonthSummary {
  return summarizeSpan(plan, log, { since: `${month}-01`, until: `${month}-${daysIn(month)}` });
}

/** Any stretch of days against what the plan sets aside for as long. */
export function summarizeSpan(plan: BudgetPlan, log: SpendingLog, span: DaySpan): MonthSummary {
  const resolve = createResolver(plan, log);
  const months = countMonths(span);
  const firstDay = dayNumber(span.since);
  const spentOn = new Array<number>(Math.max(0, dayNumber(span.until) - firstDay + 1) + 1).fill(0);

  const groups = new Map<string, SpendingGroup>();
  const addGroup = (id: string, label: string, categoryId: string | null) =>
    groups.set(id, {
      id,
      label,
      categoryId,
      isSaving: isSavingsCategory(plan, categoryId),
      planned: 0,
      actual: 0,
      lines: [],
      transactions: [],
    });
  for (const category of getTopLevelCategories(plan)) addGroup(category.id, category.name, category.id);
  addGroup(NO_CATEGORY, "Unassigned", null);

  const groupFor = (categoryId: string | null) =>
    groups.get(getCategoryPath(plan, categoryId ?? "")[0]?.id ?? NO_CATEGORY)!;

  // Everything is summed in cents, so long lists don't drift.
  let planned = 0;
  const lines = new Map<string, SpendingLine>();
  const items = [...plan.budgetItems].sort((a, b) => b.amount - a.amount);
  for (const item of items) {
    // Taken off a salary before it's paid, so it never shows up at the bank.
    if (item.fromPay || isBalanceOnly(item) || isTransferCategory(plan, item.categoryId)) continue;
    const group = groupFor(item.categoryId);
    const line = { id: item.id, label: item.label, planned: Math.round(toCents(item.amount) * months), actual: 0 };
    lines.set(item.id, line);
    group.lines.push(line);
    group.planned += line.planned;
    if (!isSavingsCategory(plan, item.categoryId)) planned += line.planned;
  }

  const unsorted = new Map<string, MonthSummary["unsorted"][number]>();
  const payments = getDebtPayments(plan, log);
  const transfers: Transaction[] = [];
  const notSpending: Transaction[] = [];
  let spent = 0;
  const within = log.transactions
    .filter(({ date }) => date >= span.since && date <= span.until)
    .sort((a, b) => b.date.localeCompare(a.date));

  for (const transaction of within) {
    const payment = payments.get(transaction.id);
    const cents = toCents(payment?.amount ?? transaction.amount);
    const place = payment ?? resolve(transaction.target);
    if (place === NOT_SPENDING) {
      (transaction.target === NOT_SPENDING ? notSpending : transfers).push(transaction);
      continue;
    }
    if (!place) {
      const { category, label } = transaction;
      const key = category ? categoryKey(category) : merchantKey(label);
      const entry = unsorted.get(key) ?? {
        key,
        label: category ?? label,
        scope: category ? ("category" as const) : ("merchant" as const),
        total: 0,
        transactions: [],
      };
      entry.total += cents;
      entry.transactions.push(transaction);
      unsorted.set(key, entry);
    } else {
      const group = groupFor(place.categoryId);
      group.actual += cents;
      group.transactions.push(payment ? { ...transaction, amount: payment.amount } : transaction);
      const line = place.itemId ? lines.get(place.itemId) : undefined;
      if (line) line.actual += cents;
      if (isSavingsCategory(plan, place.categoryId)) continue;
    }
    spent += cents;
    spentOn[dayNumber(transaction.date) - firstDay + 1] += cents;
  }

  let running = 0;
  return {
    planned: planned / 100,
    spent: spent / 100,
    groups: [...groups.values()]
      .filter((group) => group.planned > 0 || group.transactions.length > 0)
      .map((group) => ({
        ...group,
        planned: group.planned / 100,
        actual: group.actual / 100,
        lines: group.lines.map((line) => ({
          ...line,
          planned: line.planned / 100,
          actual: line.actual / 100,
        })),
      })),
    unsorted: [...unsorted.values()]
      .map((entry) => ({ ...entry, total: entry.total / 100 }))
      .sort((a, b) => b.total - a.total),
    transfers,
    notSpending,
    byDay: spentOn.map((cents) => (running += cents) / 100),
  };
}
