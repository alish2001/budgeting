import { guessRepayment } from "@/lib/debt";
import { guessAssetKind } from "@/lib/assets";
import type { ImportedAccount, ImportedData, ImportedTransaction } from "@/lib/account-import";
import { isRecord } from "@/lib/budget-normalize";
import type { AssetKind } from "@/types/budget";

/**
 * Reads an account from Lunch Money's v2 API (https://api.lunchmoney.dev/v2)
 * into the shape every import shares. Nothing here knows about plans, and
 * nothing here writes to Lunch Money.
 */
const API = "https://api.lunchmoney.dev/v2";
/** Small enough that the count visibly climbs; the API allows 2,000. */
const PAGE_SIZE = 500;
const MAX_PAGES = 200;
const MAX_WAITS = 3;
const MAX_LABEL = 80;

export type LunchMoneyFailure = "key" | "unreachable" | "busy" | "failed";

export class LunchMoneyError extends Error {
  constructor(readonly reason: LunchMoneyFailure) {
    super(`Lunch Money: ${reason}`);
  }
}

export interface LunchMoneyProgress {
  accounts?: number;
  categories?: number;
  transactions: number;
  /** The earliest purchase read so far. */
  oldest?: string;
  isDone: boolean;
}

interface ReadOptions {
  key: string;
  /** Both inclusive, as YYYY-MM-DD. */
  since: string;
  until: string;
  signal: AbortSignal;
  onProgress: (progress: LunchMoneyProgress) => void;
  /** Swapped out in tests. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Another address to ask, for tests. */
  api?: string;
}

type AskOptions = Pick<ReadOptions, "key" | "signal" | "wait" | "api">;

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });

/** The key is only ever in this request's header: not stored, logged or put in a URL. */
export async function askLunchMoney(
  path: string,
  { key, signal, wait = pause, api = API }: AskOptions,
): Promise<Record<string, unknown>> {
  for (let waits = 0; ; waits += 1) {
    let response: Response;
    try {
      response = await fetch(`${api}${path}`, {
        headers: { Authorization: `Bearer ${key}` },
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new LunchMoneyError("unreachable");
    }
    if (response.status === 429 && waits < MAX_WAITS) {
      const seconds = Number(response.headers.get("Retry-After"));
      await wait((seconds > 0 ? Math.min(seconds, 60) : 20) * 1000, signal);
      continue;
    }
    if (response.status === 401 || response.status === 403) throw new LunchMoneyError("key");
    if (response.status === 429) throw new LunchMoneyError("busy");
    const body: unknown = response.ok ? await response.json().catch(() => null) : null;
    if (signal.aborted) throw signal.reason;
    if (!isRecord(body)) throw new LunchMoneyError("failed");
    return body;
  }
}

export function listOf(body: Record<string, unknown>, name: string): Record<string, unknown>[] {
  const list = body[name];
  // A renamed field should stop the import, not look like an empty account.
  if (!Array.isArray(list)) throw new LunchMoneyError("failed");
  return list.filter(isRecord);
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Amounts come as strings, and their value in the person's own currency as a number. */
function amountOf(raw: Record<string, unknown>, field: "amount" | "balance"): number | null {
  const value = typeof raw.to_base === "number" ? raw.to_base : Number(text(raw[field]) || NaN);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

const OWED = new Set(["credit", "loan", "other liability", "mortgage"]);
const KINDS: Record<string, AssetKind> = {
  cash: "cash",
  depository: "cash",
  investment: "invested",
  brokerage: "invested",
  cryptocurrency: "invested",
  "real estate": "home",
  vehicle: "vehicle",
  "employee compensation": "other",
};

function kindOf(type: string, name: string): AssetKind {
  const guess = guessAssetKind(name);
  const kind = KINDS[type] ?? guess ?? "other";
  // An RRSP is reported as any other investment, but it can't be spent like one.
  return kind === "invested" && guess === "retirement" ? "retirement" : kind;
}

export function accountLabel(raw: Record<string, unknown>): string {
  return text(raw.display_name) || [text(raw.institution_name), text(raw.name)].filter(Boolean).join(" ");
}

function readAccount(raw: Record<string, unknown>, source: "manual" | "plaid"): ImportedAccount | null {
  const balance = amountOf(raw, "balance");
  const name = text(raw.name);
  const label = accountLabel(raw);
  if (balance === null || !label) return null;
  const type = text(raw.type).toLowerCase();
  const isClosed = raw.status === "closed" || raw.status === "deactivated";
  // Overdrawn accounts are owed, and a card that was overpaid is money you have.
  const isOwed = OWED.has(type) !== balance < 0;
  return {
    id: `lunchmoney-${source}:${raw.id}`,
    label: label.slice(0, MAX_LABEL),
    side: isOwed ? "owe" : "own",
    kind: OWED.has(type) ? "cash" : kindOf(type, `${label} ${name} ${text(raw.subtype)}`),
    value: isClosed ? 0 : Math.abs(balance),
    ...(isOwed && OWED.has(type) ? { owedAs: type } : {}),
    // Lines of credit are reported as credit too, and those aren't cleared every month.
    ...(isOwed && type === "credit" && guessRepayment(`${label} ${name} ${text(raw.subtype)}`) !== "interest"
      ? { isCard: true }
      : {}),
  };
}

function readCrypto(manual: Record<string, unknown>[], synced: Record<string, unknown>[]) {
  const accounts: ImportedAccount[] = [];
  const unpriced: string[] = [];
  const add = (id: string, label: string, balances: Record<string, unknown>[]) => {
    const priced = balances.filter((balance) => typeof balance.to_base === "number");
    // Without a price, a balance is a number of coins, not money.
    if (priced.length < balances.length) unpriced.push(label);
    if (priced.length === 0) return;
    const value = priced.reduce((sum, balance) => sum + (balance.to_base as number), 0);
    accounts.push({ id, label, side: "own", kind: "invested", value: Math.max(0, Math.round(value * 100) / 100) });
  };
  for (const raw of manual) {
    const label = text(raw.display_name) || text(raw.name) || text(raw.symbol).toUpperCase() || "Crypto";
    add(`lunchmoney-crypto:${raw.id}`, label.slice(0, MAX_LABEL), [raw]);
  }
  for (const raw of synced) {
    const provider = text(raw.provider);
    const label = text(raw.display_name) || provider.charAt(0).toUpperCase() + provider.slice(1) || "Crypto";
    const balances = Array.isArray(raw.balances) ? raw.balances.filter(isRecord) : [];
    add(`lunchmoney-wallet:${raw.id}`, label.slice(0, MAX_LABEL), balances);
  }
  return { accounts, unpriced };
}

interface Category {
  path: string[];
  kind: ImportedTransaction["kind"];
}

function readCategories(list: Record<string, unknown>[]): Map<number, Category> {
  const known = new Map<number, Category>();
  const add = (raw: Record<string, unknown>, parents: string[]) => {
    const path = [...parents, text(raw.name)].filter(Boolean);
    known.set(Number(raw.id), {
      path,
      kind:
        raw.exclude_from_totals === true ? "excluded" : raw.is_income === true ? "income" : "spending",
    });
    if (Array.isArray(raw.children)) raw.children.filter(isRecord).forEach((child) => add(child, path));
  };
  list.forEach((raw) => add(raw, []));
  return known;
}

type Raw = Record<string, unknown>;

/** The account a transaction is in: "plaid:2" or "manual:7". */
export const accountIn = (raw: Raw): string | null =>
  raw.plaid_account_id ? `plaid:${raw.plaid_account_id}` : raw.manual_account_id ? `manual:${raw.manual_account_id}` : null;

/**
 * Lunch Money folds grouped transactions into one. For a purchase and its refund that is the
 * better way to count them, but the two sides of a transfer say more apart: which account
 * the money left, and which it reached. Returns what to read, without the parents of groups
 * that are taken apart, and without the members of those that aren't.
 */
export function unfoldTransfers(list: Raw[], isTransfer: (raw: Raw) => boolean): { list: Raw[]; moves: Map<unknown, Raw> } {
  const members = Map.groupBy(list.filter(({ group_parent_id }) => typeof group_parent_id === "number"), (raw) => raw.group_parent_id);
  const moves = new Map(
    list.flatMap((raw): [unknown, Raw][] => {
      const sides = raw.is_group_parent === true ? (members.get(raw.id) ?? []) : [];
      if (sides.length < 2) return [];
      const cents = sides.reduce((sum, side) => sum + Math.round((amountOf(side, "amount") ?? NaN) * 100), 0);
      const isEven = cents === 0 && new Set(sides.map(accountIn)).size > 1;
      // Nobody said what it is, but it's the same money leaving one account for another.
      const isUnnamed = [raw, ...sides].every(({ category_id }) => typeof category_id !== "number");
      return isTransfer(raw) || sides.every(isTransfer) || (isEven && isUnnamed) ? [[raw.id, raw]] : [];
    }),
  );
  return {
    moves,
    list: list.filter((raw) => (typeof raw.group_parent_id === "number" ? moves.has(raw.group_parent_id) : !moves.has(raw.id))),
  };
}

/** The link that the members of a group share. */
export const groupLink = (groupId: unknown) => `lunchmoney-group:${groupId}`;

function readTransaction(
  raw: Raw,
  categories: Map<number, Category>,
  /** The group it was taken out of. */
  move?: Raw,
): ImportedTransaction | null {
  const date = text(raw.date).slice(0, 10);
  const amount = amountOf(raw, "amount");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || amount === null) return null;
  // Not settled, about to be deleted, or already counted through its parts or group.
  if (raw.is_pending === true || raw.status === "delete_pending") return null;
  if (raw.is_split_parent === true || (typeof raw.group_parent_id === "number" && !move)) return null;
  const categoryOf = ({ category_id }: Raw) => (typeof category_id === "number" ? categories.get(category_id) : undefined);
  const own = categoryOf(raw);
  const category = move && own?.kind !== "excluded" ? categoryOf(move) : own;
  const account = accountIn(raw);
  return {
    id: `lunchmoney:${raw.id}`,
    date,
    label: (text(raw.payee) || text(raw.original_name) || "No name").slice(0, MAX_LABEL),
    amount,
    ...(category?.path.length ? { category: category.path } : {}),
    kind: move ? "excluded" : (category?.kind ?? "spending"),
    ...(account ? { account: `lunchmoney-${account}` } : {}),
    ...(move ? { link: groupLink(move.id) } : {}),
  };
}

export async function readLunchMoney(options: ReadOptions): Promise<ImportedData> {
  const { since, until, onProgress } = options;
  const progress: LunchMoneyProgress = { transactions: 0, isDone: false };
  const report = (change: Partial<LunchMoneyProgress>) =>
    onProgress(Object.assign(progress, change) && { ...progress });

  // On its own first, so a wrong key fails once and quickly.
  const me = await askLunchMoney("/me", options);

  const [accounts, categories] = await Promise.all([
    Promise.all([
      askLunchMoney("/manual_accounts", options),
      askLunchMoney("/plaid_accounts", options),
      askLunchMoney("/crypto/manual", options),
      askLunchMoney("/crypto/synced", options),
    ]).then(([manual, plaid, cryptoManual, cryptoSynced]) => {
      const crypto = readCrypto(
        listOf(cryptoManual, "crypto_manual"),
        listOf(cryptoSynced, "crypto_synced"),
      );
      const found = [
        ...listOf(manual, "manual_accounts").map((raw) => readAccount(raw, "manual")),
        ...listOf(plaid, "plaid_accounts").map((raw) => readAccount(raw, "plaid")),
        ...crypto.accounts,
      ].filter((account): account is ImportedAccount => account !== null);
      report({ accounts: found.filter(({ value }) => value > 0).length });
      // Closed and empty ones too: purchases are still in them.
      const names = Object.fromEntries(found.map(({ id, label }) => [id, label]));
      return { found, names, unpriced: crypto.unpriced };
    }),
    askLunchMoney("/categories?format=nested", options).then((body) => {
      const found = readCategories(listOf(body, "categories"));
      report({ categories: found.size });
      return found;
    }),
  ]);

  // By id, because something added meanwhile can push a purchase onto two pages.
  const transactions = new Map<unknown, Raw>();
  let oldest = until;
  for (let page = 0; ; page += 1) {
    if (page === MAX_PAGES) throw new LunchMoneyError("failed");
    const query = new URLSearchParams({
      start_date: since,
      end_date: until,
      limit: String(PAGE_SIZE),
      offset: String(page * PAGE_SIZE),
      include_group_children: "true",
    });
    const body = await askLunchMoney(`/transactions?${query}`, options);
    for (const raw of listOf(body, "transactions")) {
      transactions.set(raw.id, raw);
      if (!readTransaction(raw, categories)) continue;
      const date = text(raw.date).slice(0, 10);
      if (date < oldest) oldest = date;
    }
    report({ transactions: transactions.size, oldest });
    if (body.has_more !== true) break;
  }
  const { list, moves } = unfoldTransfers(
    [...transactions.values()],
    ({ category_id }) => categories.get(Number(category_id))?.kind === "excluded",
  );
  report({ isDone: true });

  return {
    source: "Lunch Money",
    transactionPrefix: "lunchmoney:",
    currency: text(me.primary_currency).toUpperCase(),
    accounts: accounts.found,
    unpriced: accounts.unpriced,
    transactions: list.flatMap((raw) => readTransaction(raw, categories, moves.get(raw.group_parent_id)) ?? []),
    accountNames: accounts.names,
    since,
    until,
  };
}
