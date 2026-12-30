import type { BudgetPlan } from "@/types/budget";
import { createResolver, isTransferTarget, NOT_SPENDING, type SpendingLog, type Transaction } from "@/lib/spending";
import { E_TRANSFER, findOtherSides, looksLikeMove } from "@/lib/transfers";

/** Moves between someone's own accounts that nobody has tidied up yet. */
export interface Untidy {
  /** Two sides that fit each other and nothing else. */
  sure: [Transaction, Transaction][];
  /** Could be a move, but there's more than one way to see it. */
  unsure: { transaction: Transaction; others: Transaction[] }[];
  /** Says it's a move and isn't marked as one. Its other side isn't here. */
  unmarked: Transaction[];
  /** Marked already, with one side only. */
  alone: number;
  linked: number;
}

const DAY_MS = 86_400_000;
const SURE_DAYS = 5;

export function findUntidyMoves(plan: BudgetPlan, log: SpendingLog): Untidy {
  const resolve = createResolver(plan, log);
  const found: Untidy = { sure: [], unsure: [], unmarked: [], alone: 0, linked: log.transactions.filter(({ link }) => link).length };
  const isMarked = ({ target }: Transaction) => isTransferTarget(target);
  // Sorted into the plan by someone: that stands
  const isFree = (transaction: Transaction) => isMarked(transaction) || resolve(transaction.target) === null || transaction.target === NOT_SPENDING;
  const saysSo = (transaction: Transaction) => isMarked(transaction) || looksLikeMove(transaction.label);
  const seen = new Set<string>();
  const sidesOf = (transaction: Transaction) => findOtherSides(log, transaction).filter(isFree);
  for (const transaction of log.transactions) {
    if (transaction.link || seen.has(transaction.id) || !isFree(transaction)) continue;
    const isMaybe = E_TRANSFER.test(transaction.label);
    if (!saysSo(transaction) && !isMaybe) continue;
    const others = sidesOf(transaction).filter(({ id }) => !seen.has(id));
    const [other] = others;
    if (!other) {
      if (isMarked(transaction)) found.alone += 1;
      else if (!isMaybe) found.unmarked.push(transaction);
      continue;
    }
    seen.add(transaction.id);
    const days = Math.abs(Date.parse(transaction.date) - Date.parse(other.date)) / DAY_MS;
    const isOnly = others.length === 1 && sidesOf(other).length === 1;
    if (isOnly && days <= SURE_DAYS && transaction.account && other.account && (saysSo(transaction) || saysSo(other))) {
      seen.add(other.id);
      found.sure.push([transaction, other]);
    } else found.unsure.push({ transaction, others });
  }
  return found;
}
