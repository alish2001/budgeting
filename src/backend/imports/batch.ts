/**
 * What every source of data is turned into before it is stored. A source only has
 * to produce one of these; it never sees the database, and the rest of the app
 * never sees the source.
 */
export type AccountKind =
  | "chequing" | "savings" | "brokerage" | "retirement" | "wallet"
  | "credit_card" | "line_of_credit" | "loan" | "mortgage"
  | "property" | "vehicle" | "other" | "untracked";

export type AssetKind = "currency" | "stock" | "fund" | "crypto";

/** Something everyone can hold. Homes and cars are added by the person instead. */
export interface AssetRef {
  kind: AssetKind;
  symbol: string;
  /** Where it trades, such as "XTSE". The same ticker can be another company elsewhere. */
  market?: string;
  /** CoinGecko's id for a coin. Many coins share a ticker, but never this. */
  coinId?: string;
  name?: string;
  /** The currency it's priced in, unless it is one. */
  quote?: string;
}

export interface ImportBatch {
  source: string;
  /** Which login at the source, for one that has several. */
  login?: string;
  accounts: {
    /** The source's own id, stable from one import to the next. */
    id: string;
    name: string;
    institution?: string;
    kind: AccountKind;
    closedOn?: string;
    /** What the source said, untouched. */
    raw?: unknown;
  }[];
  /** How much an account held at the end of a day; what's owed is negative. */
  balances: { account: string; asset: AssetRef; on: string; units: number }[];
  transactions: {
    id: string;
    account: string;
    asset: AssetRef;
    on: string;
    /** Into the account is positive. */
    units: number;
    /** What the source says that is in the person's own currency, when it isn't in it. */
    baseUnits?: number;
    kind: "spending" | "income" | "transfer" | "trade" | "interest" | "fee" | "opening" | "other";
    /** Shared by lines that are one event, such as both sides of a transfer. */
    link?: string;
    label: string;
    unitPrice?: number;
    /** From the broadest to the narrowest. */
    category?: string[];
    note?: string;
    /** One part of a purchase that was split, so no bank statement has it as a line. */
    isPart?: boolean;
    /** The source's ids of what this stands in for: what it was split from, or what was grouped in it. */
    replaces?: string[];
    /** What the source said, untouched. */
    raw?: unknown;
  }[];
  /** Set when `transactions` is all there is between two days: any other from there is gone. */
  complete?: { since: string; until: string };
  /**
   * The categories are the source's own list, the same for everyone. They help to sort
   * purchases into the plan, and never become categories in it.
   */
  hasOwnCategories?: boolean;
  /** What a unit was worth in the person's own currency today, for what no market here covers. */
  quotes?: { asset: AssetRef; value: number }[];
}

/** What an asset is known by in `asset_codes`. */
export const codeOf = ({ kind, symbol, market, coinId }: AssetRef) =>
  coinId ? { scheme: "coingecko", code: coinId } : { scheme: market ?? kind, code: symbol.toUpperCase() };
export const assetKey = (asset: AssetRef) => {
  const { scheme, code } = codeOf(asset);
  return `${scheme}:${code}`;
};

export const currency = (symbol: string): AssetRef => ({ kind: "currency", symbol: symbol.toUpperCase() });
