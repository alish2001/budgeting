/** What the browser may know about connected banks. Never a token, nor Plaid's id for one. */

/**
 * `sign-in`: the bank wants the person to sign in again. `gone`: access was taken back, so it
 * has to be connected anew. `full`: no more can be connected. `twice`: it's connected already.
 */
export type BankFailure = "sign-in" | "gone" | "unreachable" | "busy" | "failed" | "full" | "twice";

export interface Bank {
  id: string;
  name: string;
  /** Connected, but nobody has said yet what to do with its accounts. Nothing comes in until then. */
  isWaiting: boolean;
  /** Its older purchases are still on their way. */
  isCatchingUp: boolean;
  lastSyncedAt: string | null;
  problem: BankFailure | null;
}

export interface Banks {
  /** This server can connect banks at all. */
  isAvailable: boolean;
  /** They are made up, for trying things out. */
  isTest: boolean;
  /** How many more this person can connect. Null is no limit. */
  left: number | null;
  banks: Bank[];
}

/** Plaid looks at most banks one to four times a day, so asking more often finds nothing. */
const FRESH_FOR_MS = 4 * 60 * 60_000;

/** Whether it's worth asking without anyone having said so. */
export function isDue({ isWaiting, isCatchingUp, problem, lastSyncedAt }: Omit<Bank, "id" | "name">, now = Date.now()): boolean {
  // Only the person can do something about these.
  if (isWaiting || problem === "sign-in" || problem === "gone") return false;
  return isCatchingUp || !lastSyncedAt || now - Date.parse(lastSyncedAt) > FRESH_FOR_MS;
}

export type Place = "new" | "skip" | (string & {});

/** An account at the bank, and what's here already that it could be. */
export interface BankAccount {
  id: string;
  name: string;
  /** The last digits of its number. */
  mask: string | null;
  /** What's owed is negative. Null when the bank didn't say. */
  value: number | null;
  currency: string;
  side: "own" | "owe";
  /** Where it goes unless the person says otherwise: new, left out, or the id of what it is here. */
  place: Place;
}

export interface BankReview {
  id: string;
  name: string;
  accounts: BankAccount[];
  /** What it can be the same as. */
  here: {
    id: string;
    name: string;
    side: "own" | "owe";
    /** Made for an account at this bank, so that one alone is it. */
    isOwn: boolean;
  }[];
}
