import type { Changed, Loaded, Undone } from "@/backend/purchases/change";
import type { BookRequest } from "@/backend/purchases/requests";
import { BooksProblem, type Books, type Findings, type Left, type Prepared } from "@/lib/assistant/books";
import type { PurchaseSummary } from "@/lib/assistant/look";
import { callApi } from "@/lib/api";
import type { Transaction } from "@/lib/spending";

/** Purchases as the account has them, asked for and changed there. See `assistant/books.ts`. */
export interface AccountBooks extends Books {
  /** What there is, for the start of a question. */
  summarize(): Promise<PurchaseSummary>;
  reread(): Promise<void>;
}

const TRIES = 3;
const WAIT_MS = 400;
export const UNREACHABLE = "Couldn’t reach the account just now, so nothing was changed. Try again in a moment.";

interface Answers {
  look: Findings;
  summary: PurchaseSummary;
  prepare: Prepared;
  change: Changed & { left: Left };
  undo: Undone;
  rows: { revision: number; transactions: Transaction[]; names: Record<string, string[]> } | null;
}

/** Whether nobody could be reached: the same request can go again, even if it did arrive. */
const isLost = (response: Response) => response.status >= 500 || response.status === 429;

/** Null when the account has moved on since. Asking again with the same ids never does anything twice. */
export async function askAccount<Do extends BookRequest["do"]>(request: BookRequest & { do: Do }): Promise<Answers[Do] | null> {
  for (let tries = 1; ; tries += 1) {
    const response = await callApi("/api/assistant/purchases", { method: "POST", body: request }).catch(() => null);
    if (response?.ok) return (await response.json()) as Answers[Do];
    if (response?.status === 409) return null;
    if (response && !isLost(response)) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      throw new BooksProblem(response.status === 401 ? "Sign in again first." : error ?? UNREACHABLE);
    }
    if (tries === TRIES) throw new BooksProblem(UNREACHABLE);
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS * tries));
  }
}

let books: AccountBooks | null = null;

/** Whoever keeps this page and the account in step says how. */
export function setAccountBooks(next: AccountBooks | null) {
  books = next;
}

const current = () => {
  if (!books) throw new BooksProblem(UNREACHABLE);
  return books;
};

/** Always the current ones. */
export const accountBooks: AccountBooks = {
  look: async (question) => current().look(question),
  prepare: async (change) => current().prepare(change),
  carryOut: async (change, label) => current().carryOut(change, label),
  bring: async (ids) => current().bring(ids),
  openMonth: async (month) => current().openMonth(month),
  finish: async () => current().finish(),
  reread: async () => current().reread(),
  summarize: async () => current().summarize(),
};

export type { Loaded };
