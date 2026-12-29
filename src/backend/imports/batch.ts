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
  name?: string;
  /** The currency it's priced in, unless it is one. */
  quote?: string;
}

export interface ImportBatch {
  source: string;
  accounts: {
    /** The source's own id, stable from one import to the next. */
    id: string;
    name: string;
    institution?: string;
    kind: AccountKind;
    closedOn?: string;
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
    kind: "spending" | "income" | "transfer" | "trade" | "interest" | "fee" | "opening";
    label: string;
    unitPrice?: number;
    /** From the broadest to the narrowest. */
    category?: string[];
    note?: string;
  }[];
}

export const currency = (symbol: string): AssetRef => ({ kind: "currency", symbol: symbol.toUpperCase() });
