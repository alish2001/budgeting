import { BooksProblem, type Books, type Change, type Prepared } from "@/lib/assistant/books";
import { describeAll } from "@/lib/assistant/describe";
import { findAnswer, findMoves, getShopKeys } from "@/lib/assistant/look";
import { findUntidyMoves } from "@/lib/assistant/moves";
import type { BudgetContextType } from "@/lib/budget-context";
import {
  CATEGORY_SEPARATOR, createResolver, merchantKey, NOT_SPENDING, withName, type SpendingLog, type Transaction,
} from "@/lib/spending";
import { standAs } from "@/lib/purchase-delta";
import { retag } from "@/lib/spending-tags";
import { dropLoneLinks, linkTransactions } from "@/lib/transfers";
import type { BudgetPlan } from "@/types/budget";

/** Everything a change means here, before any of it happens. */
function find(plan: BudgetPlan, log: SpendingLog, change: Change) {
  const keysByShop = getShopKeys(log);
  const missing: string[] = [];
  const findKeys = (shops: string[]) => [...new Set(shops.flatMap((shop) => {
    const keys = keysByShop.get(shop);
    if (!keys) missing.push(shop);
    return [...(keys ?? [])];
  }))];
  const byKey = Map.groupBy(log.transactions, ({ label }) => merchantKey(label));
  const byId = new Map(log.transactions.map((transaction) => [transaction.id, transaction]));
  const kept = new Set<string>();
  const groups = change.groups.map(({ shops, purchases, ...group }) => {
    const keys = findKeys(shops);
    const own = purchases.filter((id) => byId.has(id));
    const theirs = keys.flatMap((key) => {
      const rule = log.rules[key];
      return byKey.get(key)!.filter(({ id, target }) => {
        // Always sorted there, except this one: somebody chose that
        const isOdd = group.target !== undefined && !group.everything && rule !== undefined && target !== undefined && target !== rule && !own.includes(id);
        if (isOdd) kept.add(id);
        return !isOdd;
      });
    });
    return { ...group, keys, own, purchases: [...new Set([...theirs, ...own.map((id) => byId.get(id)!)])] };
  });
  const moves = [
    ...(change.linkTransfers ? findUntidyMoves(plan, log).sure : []),
    ...change.links.map((ids) => ids.flatMap((id) => byId.get(id) ?? [])).filter(({ length }) => length > 1),
  ];
  const names = change.names.flatMap(({ shop, name }) => findKeys([shop]).map((key): [string, string] => [key, name]));
  return { groups, moves, names, missing, kept, byKey };
}

/** Purchases in the page's memory. See `books.ts`. */
export function createLocalBooks(budget: () => BudgetContextType): Books {
  const plan = () => budget().state;
  const log = () => budget().spending;
  return {
    async look({ queries, transfers, today }) {
      return {
        total: log().transactions.length,
        answers: queries.map((query) => findAnswer(plan(), log(), query, today)),
        ...(transfers && { moves: findMoves(plan(), log()) }),
      };
    },

    async prepare(change): Promise<Prepared> {
      const { groups, moves, names, missing, kept, byKey } = find(plan(), log(), change);
      const touched = [...groups.flatMap(({ target, purchases }) => (target === undefined ? [] : purchases)), ...moves.flat()];
      const month = touched.map(({ date }) => date).sort().at(-1)?.slice(0, 7);
      const sampleOf = (list: Transaction[]) => list.find(({ date }) => month && date.startsWith(month))?.id;
      return {
        groups: groups.map(({ keys, purchases }) => ({
          purchases: purchases.length, shops: keys.length, shop: byKey.get(keys[0])?.[0].label, sample: sampleOf(purchases),
        })),
        kept: kept.size,
        described: new Set(groups.flatMap(({ keys, kind, need }) => (kind || need ? keys : []))).size,
        moves: { count: moves.length, examples: moves.slice(0, 12), sample: sampleOf(moves.flat()) },
        tidied: names.length, month, missing,
      };
    },

    async carryOut(change, label) {
      const before = log();
      const { groups, moves, names, byKey } = find(plan(), before, change);
      let next = before;
      const targets = new Map<string, string>();
      for (const { target, keys, purchases, own } of groups) {
        if (target === undefined) continue;
        next = { ...next, names: withName(next, plan(), target) };
        if (keys.length > 0) next = { ...next, rules: { ...next.rules, ...Object.fromEntries(keys.map((key) => [key, target])) } };
        for (const { id } of purchases) targets.set(id, target);
        for (const id of own) targets.set(id, target);
      }
      if (targets.size > 0) {
        const resolve = createResolver(plan(), next);
        const isMove = (target: string) => target !== NOT_SPENDING && resolve(target) === NOT_SPENDING;
        // Half of a move can't be spending, so counting one side takes the two apart
        next = { ...next, transactions: dropLoneLinks(next.transactions.map((transaction) => {
          const target = targets.get(transaction.id);
          return target === undefined ? transaction : standAs(transaction, target, isMove(target) ? transaction.link : undefined);
        })) };
      }
      next = moves.reduce((so, sides) => linkTransactions(so, sides.map(({ id }) => id)), next);
      const { angles, shops, own } = describeAll(groups, names, {
        shop: (key) => before.tags?.shops[key], own: (id) => before.tags?.own[id],
        first: (key) => {
          const first = byKey.get(key)?.[0];
          return first && { label: first.label, category: first.category?.split(CATEGORY_SEPARATOR) };
        },
      });
      if (shops.size + own.size > 0) {
        next = { ...next, tags: retag(before.tags, { angles, shops: Object.fromEntries(shops), own: Object.fromEntries(own) }) };
      }
      if (next === before) throw new BooksProblem("That’s how it is already.");
      budget().updateSpending(next, label);

      const resolve = createResolver(plan(), next);
      const waiting = next.transactions.filter(({ target }) => resolve(target) === null);
      const shopsOf = (list: Transaction[]) => new Set(list.map((transaction) => merchantKey(transaction.label)));
      return {
        purchases: waiting.length, shops: shopsOf(waiting).size,
        withoutKind: [...shopsOf(next.transactions.filter(({ target }) => resolve(target) !== NOT_SPENDING))].filter((key) => !next.tags?.shops[key]).length,
      };
    },

    bring: async () => undefined,
    openMonth: async () => undefined,
    finish: async () => undefined,
  };
}
