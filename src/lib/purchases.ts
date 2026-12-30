import { useMemo } from "react";
import { getCategoryPath, isSavingsCategory } from "@/lib/budget-plan";
import { useBudget } from "@/lib/budget-context";
import { UNSORTED, type Lens, type LensMerchant, type LensPurchase, type LensTags } from "@/lib/lens";
import { CATEGORY_SEPARATOR, createResolver, merchantKey, NOT_SPENDING, type SpendingLog, type Transaction } from "@/lib/spending";
import { getDebtPayments } from "@/lib/transfers";
import type { BudgetPlan } from "@/types/budget";

/** Top levels that don’t say what something was, the way Food does. */
const SAYS_LITTLE = /^(?:needs?|wants?|essentials?|must[- ]haves?|nice[- ]to[- ]haves?|fixed|flexible|other|misc(?:ellaneous)?)$/i;
/** Where one of those is kept instead, to group by. */
export const PLAN_ANGLE = "plan";

/** The value most of them share, or else the first. */
function mostCommon<Value>(values: Value[], keyOf: (value: Value) => string): Value {
  const counts = new Map<string, { value: Value; count: number }>();
  for (const value of values) {
    const entry = counts.get(keyOf(value));
    if (entry) entry.count += 1;
    else counts.set(keyOf(value), { value, count: 1 });
  }
  return [...counts.values()].reduce((best, entry) => (entry.count > best.count ? entry : best)).value;
}

/** As far into the path as most of them agree. */
function getSharedPath(paths: string[][]): string[] {
  const shared: string[] = [];
  let rest = paths;
  while (rest.length > 0) {
    const next = mostCommon(rest.map((path) => path[shared.length] ?? ""), (name) => name);
    rest = rest.filter((path) => path[shared.length] === next);
    if (!next || rest.length * 2 <= paths.length) break;
    shared.push(next);
  }
  return shared;
}

/**
 * Everything that was spent, described in layers, for any page that looks at purchases.
 * What kind it was comes from its own tags, its shop's tags, what's usual for shops sorted
 * in the same place, that place in the plan, and then the category it was imported with.
 */
export function describePurchases(plan: BudgetPlan, log: SpendingLog): Lens | null {
  const resolve = createResolver(plan, log);
  const payments = getDebtPayments(plan, log);
  const items = new Map(plan.budgetItems.map((item) => [item.id, item]));
  const spent = log.transactions.flatMap((line) => {
    const payment = payments.get(line.id);
    const transaction = payment ? { ...line, amount: payment.amount } : line;
    const place = payment ?? resolve(line.target);
    if (place === NOT_SPENDING || (place && isSavingsCategory(plan, place.categoryId))) return [];
    const planned = [
      ...getCategoryPath(plan, place?.categoryId ?? "").map(({ name }) => name),
      ...(place?.itemId ? [items.get(place.itemId)!.label] : []),
    ];
    const group = planned.length > 1 && SAYS_LITTLE.test(planned[0].trim()) ? planned[0] : null;
    return [{
      transaction,
      key: merchantKey(transaction.label),
      group,
      inPlan: group ? planned.slice(1) : planned,
      sorted: place?.itemId ?? place?.categoryId ?? transaction.category ?? null,
    }];
  });
  if (spent.length === 0) return null;

  // A shop that nobody described yet belongs with the ones sorted beside it
  const neighbours = new Map<string, Map<string, string[]>>();
  for (const { key, sorted } of spent) {
    const path = log.tags?.shops[key]?.path;
    if (path && sorted) neighbours.set(sorted, (neighbours.get(sorted) ?? new Map()).set(key, path));
  }
  const usualPaths = new Map([...neighbours].map(([sorted, paths]) => [sorted, getSharedPath([...paths.values()])]));

  const shops = new Map<string, { transaction: Transaction; name: string; tags: LensTags }[]>();
  for (const { transaction, key, group, inPlan, sorted } of spent) {
    const own = log.tags?.own[transaction.id];
    const shop = log.tags?.shops[key];
    const described = own?.path ? own : shop;
    const usual = described?.path ? [] : (usualPaths.get(sorted ?? "") ?? []);
    const imported = transaction.category?.split(CATEGORY_SEPARATOR) ?? [UNSORTED];
    const tags: LensTags = {
      path: described?.path ?? [usual, inPlan, imported].find((path) => path.length > 0)!,
      tags: { ...(group && { [PLAN_ANGLE]: group }), ...shop?.tags, ...own?.tags },
      unsure: described?.path ? (described.unsure ?? false) : usual.length > 0,
    };
    const named = own?.shop ?? shop?.name;
    const id = named ?? `key:${key}`;
    const list = shops.get(id) ?? [];
    list.push({ transaction, name: named ?? transaction.label, tags });
    shops.set(id, list);
  }

  const merchants: LensMerchant[] = [];
  const purchases: LensPurchase[] = [];
  for (const list of shops.values()) {
    const describe = (tags: LensTags) => JSON.stringify([tags.path, Object.entries(tags.tags).sort(), tags.unsure]);
    const usual = mostCommon(list.map(({ tags }) => tags), describe);
    const name = mostCommon(list.map((purchase) => purchase.name), (label) => label);
    merchants.push({ name, ...usual });
    for (const { transaction: { date, label, amount, note }, tags } of list) {
      purchases.push({
        date, label, amount, merchant: name,
        ...(note && { note }),
        ...(describe(tags) !== describe(usual) && { own: tags }),
      });
    }
  }
  purchases.sort((a, b) => a.date.localeCompare(b.date));
  const angles = [...(log.tags?.angles ?? [])];
  if (spent.some(({ group }) => group)) angles.push({ id: PLAN_ANGLE, label: "Plan" });
  return { angles, merchants, purchases };
}

/** The same purchases every page shows: the account's when signed in, or else this browser's. */
export function usePurchases(): Lens | null {
  const { state, spending } = useBudget();
  return useMemo(() => describePurchases(state, spending), [state, spending]);
}
