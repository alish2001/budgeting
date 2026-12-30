import type { BudgetPlan } from "@/types/budget";
import { createId } from "@/lib/budget-plan";
import { UNSORTED, type Lens, type LensMerchant } from "@/lib/lens";
import {
  CATEGORY_SEPARATOR,
  findTwins,
  matchCategory,
  merchantKey,
  type SpendingLog,
  type Transaction,
} from "@/lib/spending";
import { RESERVED_ANGLES, retag, type OwnTags, type ShopTags } from "@/lib/spending-tags";

export interface TaggedResult {
  log: SpendingLog;
  /** Purchases that came from the file, because there were none for that month. */
  added: number;
  /** In a month that has purchases, but not this one. The purchases here are the ones that count. */
  leftOut: number;
}

/**
 * Takes the descriptions from a tagged file and puts them on the purchases that are here.
 * The file's own purchases only fill months that have none, so nothing counts twice.
 */
export function describeWithFile(plan: BudgetPlan, log: SpendingLog, file: Lens): TaggedResult {
  const angleId = (id: string) => (RESERVED_ANGLES.has(id) ? `${id}-tag` : id);
  const renameTags = (tags: Record<string, string>) =>
    Object.fromEntries(Object.entries(tags).map(([id, value]) => [angleId(id), value]));
  const merchants = new Map(file.merchants.map((merchant) => [merchant.name, merchant]));

  // A key that covers two shops describes the one that's visited most.
  const visits = new Map<string, Map<string, number>>();
  for (const { label, merchant } of file.purchases) {
    const key = merchantKey(label);
    const counts = visits.get(key) ?? new Map<string, number>();
    visits.set(key, counts.set(merchant, (counts.get(merchant) ?? 0) + 1));
  }
  const shops: Record<string, ShopTags> = {};
  const describe = (key: string, { name, path, tags, unsure }: LensMerchant) => {
    if (path[0] !== UNSORTED) shops[key] = { name, path, tags: renameTags(tags), unsure };
  };
  for (const merchant of file.merchants) describe(merchantKey(merchant.name), merchant);
  for (const [key, counts] of visits) {
    const [[name]] = [...counts].sort((a, b) => b[1] - a[1]);
    describe(key, merchants.get(name)!);
  }

  const twins = findTwins(file.purchases, log.transactions);
  const covered = new Set(log.transactions.map(({ date }) => date.slice(0, 7)));
  const own: Record<string, OwnTags> = {};
  const notes = new Map<string, string>();
  const described = new Set<string>();
  const added: Transaction[] = [];
  let leftOut = 0;
  for (const purchase of file.purchases) {
    const merchant = merchants.get(purchase.merchant)!;
    const path = purchase.own?.path ?? merchant.path;
    const unsure = purchase.own?.unsure ?? merchant.unsure;
    const tags = renameTags({ ...merchant.tags, ...purchase.own?.tags });

    let id = twins.get(purchase)?.id;
    if (!id) {
      if (covered.has(purchase.date.slice(0, 7))) {
        leftOut += 1;
        continue;
      }
      id = createId();
      const isSorted = path[0] !== UNSORTED;
      const target = log.rules[merchantKey(purchase.label)] ?? (isSorted ? matchCategory(plan, path) : undefined);
      added.push({
        id, date: purchase.date, label: purchase.label, amount: purchase.amount,
        ...(target && { target }), ...(isSorted && { category: path.join(CATEGORY_SEPARATOR) }),
      });
    }
    described.add(id);
    if (purchase.note) notes.set(id, purchase.note);

    const shop = shops[merchantKey(purchase.label)];
    if (!shop && path[0] === UNSORTED) continue;
    const ownTags = Object.entries(tags).filter(([angle, value]) => shop?.tags[angle] !== value);
    const differs: OwnTags = {
      ...(shop?.name !== merchant.name && { shop: merchant.name }),
      ...((shop?.path.join("\n") !== path.join("\n") || shop.unsure !== unsure) && { path, unsure }),
      ...(ownTags.length > 0 && { tags: Object.fromEntries(ownTags) }),
    };
    if (Object.keys(differs).length > 0) own[id] = differs;
  }

  const before = log.tags && {
    ...log.tags,
    own: Object.fromEntries(Object.entries(log.tags.own).filter(([id, { by }]) => by === "person" || !described.has(id))),
  };
  const angles = file.angles.map(({ id, label }) => ({ id: angleId(id), label }));
  return {
    log: {
      ...log,
      transactions: [...log.transactions, ...added].map((transaction) => {
        const note = notes.get(transaction.id);
        return note && !transaction.note ? { ...transaction, note } : transaction;
      }),
      tags: retag(before, { angles, shops, own }),
    },
    added: added.length,
    leftOut,
  };
}
