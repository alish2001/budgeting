import type { ChangeGroup } from "@/lib/assistant/books";
import type { OwnTags, ShopTags, SpendingTags } from "@/lib/spending-tags";

/** A group with its shops found: by merchant key, the purchases by id. */
export interface FoundGroup extends Pick<ChangeGroup, "kind" | "need" | "unsure"> {
  keys: string[];
  own: string[];
}

export interface Described {
  angles: SpendingTags["angles"];
  shops: Map<string, ShopTags>;
  own: Map<string, OwnTags>;
}

/**
 * What an AI says about shops and purchases, on top of what's known. Whatever a person
 * chose stays theirs. Returns only the entries that this makes or changes.
 */
export function describeAll(
  groups: FoundGroup[],
  names: [key: string, name: string][],
  known: {
    shop: (key: string) => ShopTags | undefined;
    own: (id: string) => OwnTags | undefined;
    /** What to go by for a shop that nobody described: its first purchase. */
    first: (key: string) => { label: string; category?: string[] } | undefined;
  },
): Described {
  const shops = new Map<string, ShopTags>();
  const own = new Map<string, OwnTags>();
  const tidy = new Map(names);
  const shopNow = (key: string) => shops.get(key) ?? known.shop(key);
  for (const { keys, own: ids, kind, need, unsure } of groups) {
    if (!kind && !need) continue;
    const said: Record<string, string> = need ? { need } : {};
    for (const key of keys) {
      const before = shopNow(key);
      if (before?.by === "person") continue;
      const first = known.first(key);
      shops.set(key, {
        path: kind ?? before?.path ?? first?.category ?? ["Other"], tags: { ...before?.tags, ...said }, unsure,
        name: tidy.get(key) ?? before?.name ?? (first?.label.trim() || key),
      });
    }
    for (const id of ids) {
      const before = own.get(id) ?? known.own(id);
      if (before?.by === "person") continue;
      own.set(id, kind ? { path: kind, tags: said, unsure } : { ...before, tags: { ...before?.tags, ...said } });
    }
  }
  for (const [key, name] of tidy) {
    const before = shopNow(key);
    if (before && before.by !== "person" && before.name !== name) shops.set(key, { ...before, name });
  }
  return { angles: groups.some(({ need }) => need) ? [{ id: "need", label: "Need or want" }] : [], shops, own };
}
