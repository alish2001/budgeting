import type { Answer } from "@/lib/assistant/look";
import type { ToolInput } from "@/lib/assistant/tools";
import type { Transaction } from "@/lib/spending";

/**
 * All of someone's purchases, wherever they are. For the assistant they are in the database
 * (`src/backend/purchases/`, asked by `BackendSync`): it answers with sums and short lists,
 * and changes thousands at once. `local-books.ts` does the same with a list in memory, and
 * is what the database's answers are tested against.
 *
 * Everything goes by the app's own ids. What the model calls them stays in the driver.
 */
export interface Books {
  look(question: Question): Promise<Findings>;
  /** What a change would come to. Changes nothing. */
  prepare(change: Change): Promise<Prepared>;
  /** Done once this resolves, and one step to undo. `label` says what it was. */
  carryOut(change: Change, label: string): Promise<Left>;
  /** Has the page know these, whatever month they're from. */
  bring(ids: string[]): Promise<void>;
  /** Has the page know everything from a month. */
  openMonth(month: string): Promise<void>;
  /** Everything here has reached wherever it's kept. */
  finish(): Promise<void>;
  /** Reads again what the account changed by itself. */
  reread?(): Promise<void>;
}

/** Something to tell the person, or the model. */
export class BooksProblem extends Error {}

type ToolQuery = NonNullable<ToolInput<"query_purchases">["queries"]>[number];

export interface BookQuery extends Omit<ToolQuery, "in"> {
  in?: { item: string } | { category: string };
}

export interface Question {
  queries: BookQuery[];
  transfers?: boolean;
  /** YYYY-MM-DD, where the person is. */
  today: string;
}

export interface Findings {
  /** All the purchases there are. */
  total: number;
  answers: (Answer | { problem: string })[];
  moves?: FoundMoves;
}

export type MoveLine = Pick<Transaction, "id" | "date" | "label" | "amount"> & { account?: string };

/** Moves between own accounts that aren't tidied up yet. */
export interface FoundMoves {
  linked: number;
  sure: { count: number; examples: [MoveLine, MoveLine][] };
  unsure: { line: MoveLine; others: MoveLine[] }[];
  /** One for each shop: every month's card payment looks the same. */
  unmarked: { shop: string; count: number; total: number }[];
  alone: number;
}

export interface ChangeGroup {
  /** Any name that a shop goes by, in lower case. */
  shops: string[];
  purchases: string[];
  target?: string;
  /** Also what somebody put elsewhere by hand. */
  everything?: boolean;
  kind?: string[];
  need?: string;
  unsure: boolean;
}

export interface Change {
  groups: ChangeGroup[];
  /** Lines that are one move. */
  links: string[][];
  /** Every two sides that fit only each other. */
  linkTransfers: boolean;
  names: { shop: string; name: string }[];
}

export interface Prepared {
  groups: { purchases: number; shops: number; shop?: string; /** One in `month`, to point at. */ sample?: string }[];
  /** Left where somebody put them by hand. */
  kept: number;
  described: number;
  moves: { count: number; examples: MoveLine[][]; sample?: string };
  tidied: number;
  /** The latest month it touches. */
  month?: string;
  missing: string[];
}

export interface Left {
  purchases: number;
  shops: number;
  withoutKind: number;
}
