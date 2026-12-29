import { currency, type AccountKind, type AssetRef, type ImportBatch } from "@/backend/imports/batch";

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
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const listIn = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const OWED = new Set(["credit", "loan", "other liability", "mortgage"]);
const NO_ACCOUNT = "none";
const LUNCH_MONEY = "lunch-money";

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

function kindOf(type: string, about: string): AccountKind {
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

export function readLunchMoneyData(data: LunchMoneyData, today: string): ImportBatch {
  const base = text(data.me.primary_currency) || "cad";
  const accounts: ImportBatch["accounts"] = [];
  const balances: ImportBatch["balances"] = [];
  const owed = new Set<string>();

  const addAccount = (id: string, raw: Json, type: string, closedOn?: string) => {
    const name = text(raw.display_name) || text(raw.name) || "Account";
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
  });

  for (const [prefix, list] of [["manual", data.manualAccounts], ["plaid", data.plaidAccounts]] as const) {
    for (const raw of list) {
      const id = `${prefix}:${raw.id}`;
      const type = text(raw.type).toLowerCase();
      addAccount(id, raw, type, raw.status === "closed" ? text(raw.closed_on) || today : undefined);
      const seen = text(raw.balance_as_of ?? raw.balance_last_update).slice(0, 10);
      if (raw.status !== "closed") addBalance(id, currency(text(raw.currency) || base), seen || today, raw.balance);
    }
  }
  for (const raw of data.cryptoManual) {
    addAccount(`crypto_manual:${raw.id}`, raw, "cryptocurrency");
    addBalance(`crypto_manual:${raw.id}`, coin(raw), today, raw.balance);
  }
  for (const raw of data.cryptoSynced) {
    const id = `crypto_synced:${raw.id}`;
    addAccount(id, { ...raw, name: text(raw.display_name) || text(raw.provider) }, "cryptocurrency");
    for (const balance of listIn(raw.balances)) addBalance(id, coin(balance), today, balance.balance);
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
        if (typeof units === "string" && text(source.symbol)) addBalance(id, coin(source), on, units);
      } else addBalance(id, currency(text(row.currency) || base), on, row.balance);
    }
  }

  const categories = new Map<unknown, { path: string[]; kind: "spending" | "income" | "transfer" }>();
  const addCategory = (raw: Json, parents: string[]) => {
    const path = [...parents, text(raw.name)].filter(Boolean);
    categories.set(raw.id, {
      path,
      kind: raw.exclude_from_totals === true ? "transfer" : raw.is_income === true ? "income" : "spending",
    });
    listIn(raw.children).forEach((child) => addCategory(child, path));
  };
  data.categories.forEach((raw) => addCategory(raw, []));

  const known = new Set(accounts.map(({ id }) => id));
  const transactions: ImportBatch["transactions"] = [];
  for (const raw of data.transactions) {
    const amount = Number(raw.amount);
    if (!Number.isFinite(amount) || !text(raw.date)) continue;
    // Not settled, about to go, or already counted through its parts or group.
    if (raw.is_pending === true || raw.status === "delete_pending") continue;
    if (raw.is_split_parent === true || typeof raw.group_parent_id === "number") continue;
    const linked = raw.plaid_account_id ? `plaid:${raw.plaid_account_id}` : raw.manual_account_id ? `manual:${raw.manual_account_id}` : "";
    const category = categories.get(raw.category_id);
    transactions.push({
      id: String(raw.id),
      account: known.has(linked) ? linked : NO_ACCOUNT,
      asset: currency(text(raw.currency) || base),
      on: text(raw.date).slice(0, 10),
      // Lunch Money counts money leaving as positive.
      units: amount === 0 ? 0 : -amount,
      kind: category?.kind ?? (amount > 0 ? "spending" : "transfer"),
      label: text(raw.payee) || text(raw.original_name) || "No name",
      ...(category?.path.length ? { category: category.path } : {}),
      ...(text(raw.notes) ? { note: text(raw.notes) } : {}),
      raw,
    });
  }
  if (transactions.some(({ account }) => account === NO_ACCOUNT)) {
    accounts.push({ id: NO_ACCOUNT, name: "Not in an account", kind: "untracked" });
  }
  return { source: LUNCH_MONEY, accounts, balances, transactions };
}
