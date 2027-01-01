import type { SpendingLog, Transaction } from "@/lib/spending";
import type { OwnTags, ShopTags, SpendingTags } from "@/lib/spending-tags";

/** What is different now in the account, for whoever has some of it on the page. */
export interface PurchaseDelta {
  /** How these stand now. Only purchases that were asked about. */
  rows: { ids: string[]; target: string | null; link: string | null }[];
  names: SpendingLog["names"];
  /** Null is gone. */
  rules: Record<string, string | null>;
  /** Left out when no description changed. */
  tags?: { angles: SpendingTags["angles"]; shops: Record<string, ShopTags | null>; own: Record<string, OwnTags | null> };
}

function patch<Value>(before: Record<string, Value>, changes: Record<string, Value | null>, isFree: (key: string) => boolean): Record<string, Value> {
  const next = { ...before };
  for (const [key, value] of Object.entries(changes)) {
    if (!isFree(key)) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** By id, for finding what is still the very same thing. */
const rowsOf = ({ transactions }: SpendingLog) => new Map(transactions.map((transaction) => [transaction.id, transaction]));

/**
 * The purchases with what changed in the account. With `known`, only what is still the same
 * as there: anything else was changed here since, and stays. Whatever isn't different stays
 * the same object, so nothing takes it for a change to save.
 */
export function applyDelta(log: SpendingLog, { rows, names, rules, tags }: PurchaseDelta, known: SpendingLog = log): SpendingLog {
  const states = new Map(rows.flatMap((row) => row.ids.map((id) => [id, row] as const)));
  let next = log;
  if (states.size > 0) {
    const same = known === log ? null : rowsOf(known);
    const transactions = log.transactions.map((transaction) => {
      const now = states.get(transaction.id);
      return now && (!same || same.get(transaction.id) === transaction) ? standAs(transaction, now.target ?? undefined, now.link ?? undefined) : transaction;
    });
    if (transactions.some((transaction, index) => transaction !== log.transactions[index])) next = { ...next, transactions };
  }
  if (Object.keys(names).length > 0) next = { ...next, names: { ...next.names, ...names } };
  if (Object.keys(rules).length > 0) next = { ...next, rules: patch(next.rules, rules, (key) => log.rules[key] === known.rules[key]) };
  if (tags) {
    const shops = patch(next.tags?.shops ?? {}, tags.shops, (key) => log.tags?.shops[key] === known.tags?.shops[key]);
    const own = patch(next.tags?.own ?? {}, tags.own, (key) => log.tags?.own[key] === known.tags?.own[key]);
    next = { ...next, tags: { angles: tags.angles, shops, own } };
    if (Object.keys(shops).length + Object.keys(own).length === 0) delete next.tags;
  }
  return next;
}

/** Whatever is still as in `to` goes back to how it was in `from`. */
export function takeBack(log: SpendingLog, to: SpendingLog, from: SpendingLog): SpendingLog {
  if (log === to) return from;
  const [there, before] = [rowsOf(to), rowsOf(from)];
  return {
    ...log, names: { ...from.names, ...log.names },
    transactions: log.transactions.map((transaction) => (there.get(transaction.id) === transaction ? before.get(transaction.id) : undefined) ?? transaction),
    rules: log.rules === to.rules ? from.rules : log.rules,
    ...(log.tags === to.tags && { tags: from.tags }),
  };
}

/** The same purchase, sorted and linked like this. */
export function standAs(transaction: Transaction, target: string | undefined, link: string | undefined): Transaction {
  if (transaction.target === target && transaction.link === link) return transaction;
  const next = { ...transaction, target, link };
  if (target === undefined) delete next.target;
  if (link === undefined) delete next.link;
  return next;
}
