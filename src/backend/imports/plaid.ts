import { currency, type AccountKind, type ImportBatch } from "@/backend/imports/batch";
import { kindOf } from "@/backend/imports/lunch-money";
import type { BankFailure } from "@/lib/banks";
import { isCardPayment } from "@/lib/spending";

/**
 * Plaid's API, and what it says as an import batch. Knows nothing about people or the
 * database. Field names are from https://plaid.com/docs/api.
 */
type Json = Record<string, unknown>;

export const PLAID = "plaid";

export interface PlaidAccount extends Json {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: { current: number | null; iso_currency_code: string | null; unofficial_currency_code: string | null };
}

export interface PlaidTransaction extends Json {
  transaction_id: string;
  account_id: string;
  /** Out of the account is positive. */
  amount: number;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name?: string | null;
  pending: boolean;
  iso_currency_code: string | null;
  unofficial_currency_code: string | null;
  personal_finance_category: { primary: string; detailed: string } | null;
}

/** What is new at a bank since a cursor. */
export interface PlaidNews {
  accounts: PlaidAccount[];
  /** New and corrected alike. */
  transactions: PlaidTransaction[];
  /** Ids that are gone there. */
  removed: string[];
  cursor: string;
  /** More of the past is still to come. */
  isCatchingUp: boolean;
}

export interface PlaidSettings {
  api: string;
  clientId: string;
  secret: string;
  /** Made-up banks, which cost nothing. */
  isTest: boolean;
  /** How many banks can ever be connected, by one person and by everyone together. */
  limits: { person: number; everyone: number };
}

const HOSTS = { sandbox: "https://sandbox.plaid.com", production: "https://production.plaid.com" };
/** As many as Plaid's free Trial has room for. */
const EVERYONE = 10;
const PERSON = 3;

/** Null when this server has no Plaid keys, and then nobody is offered to connect a bank. */
export function readPlaidSettings(settings: Record<string, string | undefined> = process.env): PlaidSettings | null {
  const { PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV, PLAID_API, VERCEL_ENV } = settings;
  if (!PLAID_CLIENT_ID || !PLAID_SECRET) return null;
  // Real banks only on the live site: a preview runs code nobody has reviewed yet.
  const isTest = PLAID_ENV !== "production" || (VERCEL_ENV !== undefined && VERCEL_ENV !== "production");
  const read = (value: string | undefined, usual: number) => {
    if (value === undefined || value.trim() === "") return isTest ? Infinity : usual;
    const count = Number(value);
    // A typo must not mean "no limit"
    return Number.isInteger(count) && count >= 0 ? count : 0;
  };
  return {
    api: PLAID_API ?? (isTest ? HOSTS.sandbox : HOSTS.production), clientId: PLAID_CLIENT_ID, secret: PLAID_SECRET, isTest,
    limits: { person: read(settings.PLAID_BANKS_EACH, PERSON), everyone: read(settings.PLAID_BANKS_TOTAL, EVERYONE) },
  };
}

export class PlaidError extends Error {
  constructor(readonly reason: BankFailure, readonly code = "") {
    super(`Plaid: ${code || reason}`);
  }
}

/** Nothing brings these back but connecting the bank again. */
const GONE = new Set(["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN", "USER_PERMISSION_REVOKED", "ACCESS_NOT_GRANTED", "ITEM_NOT_SUPPORTED"]);

function reasonFor(type: unknown, code: string): BankFailure {
  if (GONE.has(code)) return "gone";
  if (type === "RATE_LIMIT_EXCEEDED") return "busy";
  if (type === "INSTITUTION_ERROR") return "unreachable";
  if (type === "ITEM_ERROR" && !/^(PRODUCT|NO_)/.test(code)) return "sign-in";
  return "failed";
}

export async function askPlaid(settings: PlaidSettings, path: string, body: Json, signal: AbortSignal = AbortSignal.timeout(30_000)): Promise<Json> {
  let response: Response;
  try {
    response = await fetch(`${settings.api}${path}`, {
      method: "POST", signal, cache: "no-store",
      headers: {
        "content-type": "application/json", "plaid-version": "2020-09-14",
        "plaid-client-id": settings.clientId, "plaid-secret": settings.secret,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new PlaidError("unreachable");
  }
  const answer = (await response.json().catch(() => null)) as Json | null;
  if (response.ok && answer) return answer;
  const code = typeof answer?.error_code === "string" ? answer.error_code : String(response.status);
  // Their support asks for the request's id. Neither says anything about the person.
  console.error("Plaid:", path, code, answer?.request_id ?? "");
  throw new PlaidError(reasonFor(answer?.error_type, code), code);
}

/** As far back as Plaid goes. It can't be asked for more later. */
const DAYS = 730;

/** A short-lived pass that opens Plaid's own window in the browser. With a token, to sign in to that bank again. */
export async function createLink(settings: PlaidSettings, userId: string, token?: string): Promise<string> {
  const answer = await askPlaid(settings, "/link/token/create", {
    client_name: "Oversight", language: "en", country_codes: ["CA", "US"],
    // Only says which sessions are one person's. Never a name or an email address.
    user: { client_user_id: userId },
    ...(token ? { access_token: token } : { products: ["transactions"], transactions: { days_requested: DAYS } }),
  });
  return String(answer.link_token);
}

/** From here on the connection exists, and counts. */
export async function exchange(settings: PlaidSettings, publicToken: string): Promise<{ token: string; itemId: string }> {
  const answer = await askPlaid(settings, "/item/public_token/exchange", { public_token: publicToken });
  return { token: String(answer.access_token), itemId: String(answer.item_id) };
}

/** Ends the connection at Plaid, and with it what it costs. One that's gone already is fine. */
export async function endItem(settings: PlaidSettings, token: string): Promise<void> {
  try {
    await askPlaid(settings, "/item/remove", { access_token: token });
  } catch (error) {
    if (!(error instanceof PlaidError && (error.code === "ITEM_NOT_FOUND" || error.code === "INVALID_ACCESS_TOKEN"))) throw error;
  }
}

/** Balances as of the bank's last update, which is free to ask for, unlike one to the minute. */
export async function readAccounts(settings: PlaidSettings, token: string, signal?: AbortSignal): Promise<PlaidAccount[]> {
  const answer = await askPlaid(settings, "/accounts/get", { access_token: token }, signal);
  return answer.accounts as PlaidAccount[];
}

const PAGE_SIZE = 500;
const MAX_PAGES = 100;
const TRIES = 3;

/** Everything since `cursor`, or ever. */
export async function readNews(settings: PlaidSettings, token: string, cursor: string | null, signal: AbortSignal): Promise<PlaidNews> {
  const accounts = await readAccounts(settings, token, signal);
  for (let tries = 1; ; tries++) {
    const transactions = new Map<string, PlaidTransaction>();
    const removed = new Set<string>();
    let next = cursor ?? "";
    let status: unknown;
    try {
      for (let page = 0, hasMore = true; hasMore; page++) {
        if (page === MAX_PAGES) throw new PlaidError("failed", "TOO_MANY_PAGES");
        const answer = await askPlaid(settings, "/transactions/sync", { access_token: token, count: PAGE_SIZE, ...(next && { cursor: next }) }, signal);
        for (const row of [...(answer.added as PlaidTransaction[]), ...(answer.modified as PlaidTransaction[])]) {
          transactions.set(row.transaction_id, row);
          removed.delete(row.transaction_id);
        }
        for (const { transaction_id } of answer.removed as { transaction_id: string }[]) {
          transactions.delete(transaction_id);
          removed.add(transaction_id);
        }
        next = String(answer.next_cursor ?? "");
        status = answer.transactions_update_status;
        hasMore = answer.has_more === true;
      }
      return {
        accounts, transactions: [...transactions.values()], removed: [...removed], cursor: next,
        isCatchingUp: status === "NOT_READY" || status === "INITIAL_UPDATE_COMPLETE",
      };
    } catch (error) {
      // It changed while it was being read. Plaid says to start again from the first page.
      if (tries < TRIES && error instanceof PlaidError && error.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") continue;
      throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// As a batch
// ---------------------------------------------------------------------------

const firstWord = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).find(Boolean) ?? "";

/** With the bank in it, unless it says so itself: many banks just call it "Chequing". */
export function nameAccount({ name, official_name }: Pick<PlaidAccount, "name" | "official_name">, bank: string): string {
  const own = name?.trim() || official_name?.trim() || "Account";
  return own.toLowerCase().includes(firstWord(bank)) ? own : `${bank} ${own}`;
}

export function kindOfAccount({ type, subtype, name, official_name }: PlaidAccount): AccountKind {
  const about = [name, official_name, subtype].filter(Boolean).join(" ");
  if (type === "loan" && /line of credit|home equity|heloc|overdraft/i.test(about)) return "line_of_credit";
  return kindOf(type, about);
}

const OWED = new Set<AccountKind>(["credit_card", "line_of_credit", "loan", "mortgage"]);
export const isOwed = (kind: AccountKind) => OWED.has(kind);

/** Plaid's groups, in words that plans use. */
const GROUPS: Record<string, string> = {
  INCOME: "Income", LOAN_PAYMENTS: "Loan payments", BANK_FEES: "Bank fees", ENTERTAINMENT: "Entertainment", FOOD_AND_DRINK: "Food and drink",
  GENERAL_MERCHANDISE: "Shopping", HOME_IMPROVEMENT: "Home", MEDICAL: "Health", PERSONAL_CARE: "Personal care", GENERAL_SERVICES: "Services",
  GOVERNMENT_AND_NON_PROFIT: "Government and donations", TRANSPORTATION: "Transportation", TRAVEL: "Travel", RENT_AND_UTILITIES: "Rent and utilities",
};
/** Where its own name would end up in the wrong place, or says little. */
const NAMES: Record<string, string> = {
  INCOME_WAGES: "Pay", RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: "Electricity and heating", RENT_AND_UTILITIES_TELEPHONE: "Phone",
  FOOD_AND_DRINK_RESTAURANT: "Restaurants", FOOD_AND_DRINK_FAST_FOOD: "Takeout", FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: "Alcohol",
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: "Clothing", GENERAL_MERCHANDISE_PET_SUPPLIES: "Pets", MEDICAL_VETERINARY_SERVICES: "Vet",
  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: "Pharmacy", PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: "Gym", GENERAL_SERVICES_AUTOMOTIVE: "Car",
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: "Taxi and rides", ENTERTAINMENT_TV_AND_MOVIES: "TV and movies", LOAN_PAYMENTS_CAR_PAYMENT: "Car payment",
};

/** "FOOD_AND_DRINK_GROCERIES" as Food and drink, then Groceries. Null for one we don't know. */
export function readCategory(primary: string, detailed: string): string[] | null {
  const group = GROUPS[primary];
  if (!group) return null;
  const own = detailed.startsWith(`${primary}_`) ? detailed.slice(primary.length + 1) : "";
  // "Other food and drink" is no more than food and drink.
  if (!own || own.startsWith("OTHER_")) return [group];
  const words = own.toLowerCase().replaceAll("_", " ");
  return [group, NAMES[detailed] ?? words[0].toUpperCase() + words.slice(1)];
}

type Sorted = Pick<ImportBatch["transactions"][number], "kind" | "category">;
/** Rent and friends are paid by e-transfer too, so one isn't taken for a move between your own accounts. */
const E_TRANSFER = /e-?\s?transfer|interac|virement/i;

export function sortTransaction({ name, amount, personal_finance_category: about }: Pick<PlaidTransaction, "name" | "amount" | "personal_finance_category">): Sorted {
  // Money in that nobody named could be pay, a refund or a move.
  const open: Sorted = { kind: amount > 0 ? "spending" : "other" };
  if (isCardPayment(name)) return { kind: "transfer" };
  if (!about) return open;
  const { primary, detailed } = about;
  if (detailed === "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT") return { kind: "transfer" };
  if (/^TRANSFER_(IN|OUT)$/.test(primary)) {
    if (detailed === "TRANSFER_OUT_WITHDRAWAL") return { kind: "spending", category: ["Cash"] };
    const isMove = /_(ACCOUNT_TRANSFER|SAVINGS|INVESTMENT_AND_RETIREMENT_FUNDS)$/.test(detailed) && !E_TRANSFER.test(name);
    return isMove ? { kind: "transfer" } : open;
  }
  const category = readCategory(primary, detailed);
  if (!category) return open;
  return { kind: primary === "INCOME" ? "income" : "spending", category };
}

const codeOf = (row: { iso_currency_code: string | null; unofficial_currency_code: string | null }) =>
  row.iso_currency_code ?? row.unofficial_currency_code ?? "CAD";

export function readPlaidNews({ accounts, transactions }: PlaidNews, { login, bank, today }: { login: string; bank: string; today: string }): ImportBatch {
  const labels = accounts.map((account) => nameAccount(account, bank));
  const known = new Set(accounts.map(({ account_id }) => account_id));
  return {
    source: PLAID, login, hasOwnCategories: true,
    accounts: accounts.map((account, index) => ({
      id: account.account_id, kind: kindOfAccount(account), institution: bank, raw: account,
      // Two cards with one name are told apart the way people do it.
      name: labels.filter((label) => label === labels[index]).length > 1 && account.mask ? `${labels[index]} ${account.mask}` : labels[index],
    })),
    balances: accounts.flatMap((account) => {
      const { current } = account.balances;
      if (current === null) return [];
      return [{
        account: account.account_id, asset: currency(codeOf(account.balances)), on: today,
        units: isOwed(kindOfAccount(account)) ? -current || 0 : current,
      }];
    }),
    transactions: transactions.flatMap((raw) => {
      // What isn't settled changes its id and often its amount, and comes again when it is.
      if (raw.pending || !known.has(raw.account_id)) return [];
      return [{
        id: raw.transaction_id, account: raw.account_id, asset: currency(codeOf(raw)),
        // The day it was bought, not the day it reached the bank.
        on: raw.authorized_date ?? raw.date, units: -raw.amount || 0,
        label: raw.merchant_name?.trim() || raw.name.trim() || "No name", ...sortTransaction(raw), raw,
      }];
    }),
  };
}
