import { assetKey, currency, type AccountKind, type AssetRef, type ImportBatch } from "@/backend/imports/batch";
import { accountIn, accountLabel, askLunchMoney, groupLink, listOf, LunchMoneyError, unfoldTransfers } from "@/lib/lunch-money";

/**
 * Lunch Money's v2 API as an import batch. Beyond what the in-app importer reads,
 * it takes the monthly balance history, so net worth has a past from the first day.
 * Field names are from the published spec (`@lunch-money/v2-api-spec` 2.11.4).
 */
type Json = Record<string, unknown>;

export interface LunchMoneyData {
  me: Json;
  manualAccounts: Json[];
  plaidAccounts: Json[];
  cryptoManual: Json[];
  cryptoSynced: Json[];
  categories: Json[];
  transactions: Json[];
  balanceHistory: Json[];
  /** Both inclusive. Set when `transactions` is everything between them. */
  complete?: { since: string; until: string };
}

const PAGE_SIZE = 1000;
const MAX_PAGES = 200;

interface FetchOptions {
  lastSync?: Date | string | null;
  key: string;
  since: string;
  until: string;
  signal: AbortSignal;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Whose key it is, or a LunchMoneyError: the cheapest way to try one. */
export const askWhoseKey = (options: Pick<FetchOptions, "key" | "signal" | "wait">): Promise<Json> =>
  askLunchMoney("/me", { ...options, api: process.env.LUNCH_MONEY_API });

/** Reads everything, and only reads. The key goes in the request's header and nowhere else. */
export async function fetchLunchMoney({ since, until, lastSync, ...options }: FetchOptions): Promise<LunchMoneyData> {
  const ask = (path: string) => askLunchMoney(path, { ...options, api: process.env.LUNCH_MONEY_API });
  // On its own first, so a refused key fails once.
  const me = await askWhoseKey(options);
  const [manual, plaid, cryptoManual, cryptoSynced, categories, history] = await Promise.all([
    ask("/manual_accounts"), ask("/plaid_accounts"), ask("/crypto/manual"), ask("/crypto/synced"),
    ask("/categories?format=nested"), ask("/balance_history"),
  ]);
  // By id, because something added meanwhile can push a purchase onto two pages.
  const transactions = new Map<unknown, Json>();
  // Only a complete date range can prove deletion. Older corrections arrive
  // separately, including changes to purchases dated years before this sync.
  const previous = lastSync ? new Date(lastSync).getTime() : null;
  const boundary = previous ? new Date(previous - 30 * 86400000).toISOString().slice(0, 10) : since;
  const recent = boundary > since && boundary <= until ? boundary : since;
  async function pages(start: string, end: string, updated?: string) {
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) throw new LunchMoneyError("failed");
      const body = await ask(`/transactions?${new URLSearchParams({
        start_date: start, end_date: end, include_group_children: "true", limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE),
        ...(updated ? { updated_since: updated } : {}),
      })}`);
      if (!Array.isArray(body.transactions) || typeof body.has_more !== "boolean") throw new LunchMoneyError("failed");
      listOf(body, "transactions").forEach((raw) => transactions.set(raw.id, raw));
      if (!body.has_more) break;
    }
  }
  if (previous && recent > since) {
    const yesterday = new Date(Date.parse(recent) - 86400000).toISOString().slice(0, 10);
    await pages(since, yesterday, new Date(previous - 5 * 60000).toISOString());
  }
  await pages(recent, until);
  return {
    me, manualAccounts: listOf(manual, "manual_accounts"), plaidAccounts: listOf(plaid, "plaid_accounts"),
    cryptoManual: listOf(cryptoManual, "crypto_manual"), cryptoSynced: listOf(cryptoSynced, "crypto_synced"),
    categories: listOf(categories, "categories"), balanceHistory: listOf(history, "balance_history"),
    transactions: [...transactions.values()], complete: { since: recent, until },
  };
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const listIn = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const OWED = new Set(["credit", "loan", "other liability", "mortgage"]);
/** For purchases that aren't in any account, or in one the person left out. */
export const NO_ACCOUNT = "none";
export const LUNCH_MONEY = "lunch-money";

/** What the in-app importer calls each kind of thing, and what it is here. */
const APP_PREFIXES: Record<string, { kind: "account" | "transaction"; prefix: string }> = {
  lunchmoney: { kind: "transaction", prefix: "" },
  "lunchmoney-manual": { kind: "account", prefix: "manual:" },
  "lunchmoney-plaid": { kind: "account", prefix: "plaid:" },
  "lunchmoney-crypto": { kind: "account", prefix: "crypto_manual:" },
  "lunchmoney-wallet": { kind: "account", prefix: "crypto_synced:" },
};

export interface RecordName {
  source: string;
  kind: "account" | "transaction";
  externalId: string;
}

/** Which record an app id like "lunchmoney:123" is about, so both importers mean the same row. */
export function toRecord(appId: string): RecordName | null {
  const [, start, id] = /^([^:]+):(.+)$/.exec(appId) ?? [];
  const known = start !== undefined && Object.hasOwn(APP_PREFIXES, start) ? APP_PREFIXES[start] : null;
  return known && { source: LUNCH_MONEY, kind: known.kind, externalId: known.prefix + id };
}

/** The other way around. */
export function toAppId({ source, kind, externalId }: RecordName): string | null {
  if (source !== LUNCH_MONEY) return null;
  const found = Object.entries(APP_PREFIXES).find(([, known]) => known.kind === kind && externalId.startsWith(known.prefix));
  return found ? `${found[0]}:${externalId.slice(found[1].prefix.length)}` : null;
}

/** From the words a source uses for an account, such as "credit" and "RRSP savings". */
export function kindOf(type: string, about: string): AccountKind {
  if (type === "credit") return /line of credit|\bs?loc\b|heloc/i.test(about) ? "line_of_credit" : "credit_card";
  if (type === "mortgage" || (OWED.has(type) && /mortgage/i.test(about))) return "mortgage";
  if (OWED.has(type)) return "loan";
  if (/\brrsp|rrif|lira|pension|retirement|401k/i.test(about)) return "retirement";
  if (type === "investment" || type === "brokerage") return "brokerage";
  if (type === "cryptocurrency") return "wallet";
  if (type === "real estate") return "property";
  if (type === "vehicle") return "vehicle";
  if (type === "cash" || type === "depository") return /saving|hisa|gic/i.test(about) ? "savings" : "chequing";
  return "other";
}

/** The last day of a month that has passed, or today for the one we're in. */
function endOf(month: string, today: string): string {
  const [year, number] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  return last < today ? last : today;
}

export interface SourceCategory {
  path: string[];
  kind: "spending" | "income" | "transfer";
  isGroup: boolean;
  isArchived: boolean;
}

/** Every category and group by its id at Lunch Money. */
export function readCategories(list: Json[]): Map<unknown, SourceCategory> {
  const categories = new Map<unknown, SourceCategory>();
  const add = (raw: Json, parents: string[]) => {
    const path = [...parents, text(raw.name)].filter(Boolean);
    categories.set(raw.id, {
      path,
      kind: raw.exclude_from_totals === true ? "transfer" : raw.is_income === true ? "income" : "spending",
      isGroup: raw.is_group === true,
      isArchived: raw.archived === true,
    });
    listIn(raw.children).forEach((child) => add(child, path));
  };
  list.forEach((raw) => add(raw, []));
  return categories;
}

export const isClosed = (raw: Json) => raw.status === "closed" || raw.status === "deactivated";

export function readLunchMoneyData(data: LunchMoneyData, today: string): ImportBatch {
  const base = text(data.me.primary_currency) || "cad";
  const accounts: ImportBatch["accounts"] = [];
  const balances: ImportBatch["balances"] = [];
  const owed = new Set<string>();
  const quotes = new Map<string, NonNullable<ImportBatch["quotes"]>[number]>();
  /** What each account is kept in. */
  const currencies = new Map<string, string>();
  /** What one of it is worth, by what Lunch Money says all of it is worth. */
  const addQuote = (asset: AssetRef, raw: Json) => {
    const units = Number(raw.balance);
    if (typeof raw.to_base !== "number" || !Number.isFinite(units) || Math.abs(units) < 1e-9) return;
    const value = Math.abs(raw.to_base / units);
    if (value > 0 && asset.symbol !== base.toUpperCase()) quotes.set(assetKey(asset), { asset, value });
  };

  const addAccount = (id: string, raw: Json, type: string, closedOn?: string) => {
    const name = accountLabel(raw) || "Account";
    const kind = kindOf(type, `${name} ${text(raw.name)} ${text(raw.subtype)}`);
    if (OWED.has(type)) owed.add(id);
    accounts.push({ id, name, institution: text(raw.institution_name) || undefined, kind, closedOn, raw });
  };
  const addBalance = (account: string, asset: AssetRef, on: string, amount: unknown) => {
    const units = Number(amount);
    if (amount === null || amount === "" || !Number.isFinite(units)) return;
    balances.push({ account, asset, on, units: owed.has(account) && units !== 0 ? -units : units });
  };
  const coin = (raw: Json): AssetRef => ({
    kind: "crypto", symbol: text(raw.symbol).toUpperCase(), name: text(raw.name) || undefined, quote: "USD",
    coinId: text(raw.coingecko_id) || undefined,
  });
  /** By account and ticker: the balance history only has the ticker. */
  const coins = new Map<string, AssetRef>();
  const addCoin = (account: string, raw: Json) => {
    const asset = coin(raw);
    coins.set(`${account}|${asset.symbol}`, asset);
    addBalance(account, asset, today, raw.balance);
    addQuote(asset, raw);
  };

  for (const [prefix, list] of [["manual", data.manualAccounts], ["plaid", data.plaidAccounts]] as const) {
    for (const raw of list) {
      const id = `${prefix}:${raw.id}`;
      const type = text(raw.type).toLowerCase();
      addAccount(id, raw, type, isClosed(raw) ? text(raw.closed_on) || today : undefined);
      const kept = currency(text(raw.currency) || base);
      currencies.set(id, kept.symbol);
      if (isClosed(raw)) continue;
      const seen = text(raw.balance_as_of ?? raw.balance_last_update).slice(0, 10);
      if (seen && seen < today) addBalance(id, kept, seen, raw.balance);
      // Also as of today, as that is what Lunch Money shows, whatever was bought since.
      addBalance(id, kept, today, raw.balance);
      addQuote(kept, raw);
    }
  }
  for (const raw of data.cryptoManual) {
    addAccount(`crypto_manual:${raw.id}`, raw, "cryptocurrency");
    addCoin(`crypto_manual:${raw.id}`, raw);
  }
  for (const raw of data.cryptoSynced) {
    const id = `crypto_synced:${raw.id}`;
    addAccount(id, { ...raw, name: text(raw.display_name) || text(raw.provider) }, "cryptocurrency");
    for (const balance of listIn(raw.balances)) addCoin(id, balance);
  }

  for (const entry of data.balanceHistory) {
    const source = entry.source as Json;
    const type = text(source.type);
    const id = `${type}:${source[`${type}_account_id`] ?? source[`${type}_id`]}`;
    const history = listIn(entry.balances).filter((row) => row.type === "historical");
    if (type === "deleted" && history.length > 0) {
      // Gone from the account, but it was part of what you were worth.
      const lastMonth = history.map((row) => text(row.month)).sort().at(-1)!;
      const [year, month] = lastMonth.split("-").map(Number);
      addAccount(id, source, text(source.account_type).toLowerCase(), new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10));
    }
    if (!accounts.some((account) => account.id === id)) continue;
    for (const row of history) {
      const on = endOf(text(row.month), today);
      const units = row.crypto_balance;
      // A coin without its amount is only a value, which says nothing about how many.
      if (text(source.symbol) || type.startsWith("crypto")) {
        if (typeof units === "string" && text(source.symbol)) addBalance(id, coins.get(`${id}|${text(source.symbol).toUpperCase()}`) ?? coin(source), on, units);
      } else addBalance(id, currency(text(row.currency) || base), on, row.balance);
    }
  }

  const categories = readCategories(data.categories);
  const known = new Set(accounts.map(({ id }) => id));
  const transactions: ImportBatch["transactions"] = [];
  const { list, moves } = unfoldTransfers(data.transactions, ({ category_id }) => categories.get(category_id)?.kind === "transfer");
  const members = Map.groupBy(data.transactions.filter(({ group_parent_id }) => typeof group_parent_id === "number"), (raw) => raw.group_parent_id);
  for (const raw of list) {
    const amount = Number(raw.amount);
    if (!Number.isFinite(amount) || !text(raw.date)) continue;
    // Not settled, about to go, or already counted through its parts or group.
    if (raw.is_pending === true || raw.status === "delete_pending") continue;
    if (raw.is_split_parent === true) continue;
    const linked = accountIn(raw) ?? "";
    const move = moves.get(raw.group_parent_id);
    const own = categories.get(raw.category_id);
    const category = move && own?.kind !== "transfer" ? categories.get(move.category_id) : own;
    const spentIn = (text(raw.currency) || base).toUpperCase();
    const isPart = typeof raw.split_parent_id === "number";
    // Kept with the group, as a bank still lists them one by one.
    const parts = raw.is_group_parent === true ? (members.get(raw.id) ?? []).map((part) => ({
      id: String(part.id), account: accountIn(part), date: text(part.date).slice(0, 10), label: text(part.payee) || text(part.original_name),
      amount: typeof part.to_base === "number" ? part.to_base : Number(part.amount),
    })) : undefined;
    const replaces = [...(isPart ? [String(raw.split_parent_id)] : []), ...(parts ?? []).map(({ id }) => id)];
    const inBase = typeof raw.to_base === "number" ? -raw.to_base || 0 : undefined;
    // Something bought abroad leaves the account in the account's own currency.
    const isConverted = inBase !== undefined && currencies.get(linked) === base.toUpperCase() && spentIn !== base.toUpperCase();
    transactions.push({
      id: String(raw.id),
      account: known.has(linked) ? linked : NO_ACCOUNT,
      asset: currency(isConverted ? base : spentIn),
      on: text(raw.date).slice(0, 10),
      // Lunch Money counts money leaving as positive.
      units: isConverted ? inBase : -amount || 0,
      ...(inBase !== undefined && !isConverted && spentIn !== base.toUpperCase() ? { baseUnits: inBase } : {}),
      // Money in that nobody named could be pay, a refund or a move.
      kind: move ? "transfer" : (category?.kind ?? (amount > 0 ? "spending" : "other")),
      ...(move ? { link: groupLink(move.id) } : {}),
      label: text(raw.payee) || text(raw.original_name) || "No name",
      ...(category?.path.length ? { category: category.path } : {}),
      ...(text(raw.notes) ? { note: text(raw.notes) } : {}),
      ...(isPart && { isPart }), ...(replaces.length > 0 && { replaces }),
      raw: parts ? { ...raw, parts } : raw,
    });
  }
  if (transactions.some(({ account }) => account === NO_ACCOUNT)) {
    accounts.push({ id: NO_ACCOUNT, name: "Not in an account", kind: "untracked" });
  }
  return { source: LUNCH_MONEY, accounts, balances, transactions, quotes: [...quotes.values()], complete: data.complete };
}
