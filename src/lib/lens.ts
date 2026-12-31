import { isRecord } from "@/lib/budget-normalize";

/**
 * Purchases described in layers by an AI, so they can be looked at from any
 * distance. Each shop is described once: zooming and regrouping only ever
 * re-adds the same purchases, so every level comes to the same total.
 */
export interface Lens {
  /** Other ways to look at the same purchases, such as need or want. */
  angles: LensAngle[];
  merchants: LensMerchant[];
  purchases: LensPurchase[];
}

export interface LensAngle {
  id: string;
  label: string;
}

export interface LensTags {
  /** From the broadest kind to the narrowest: ["Food", "Eating out", "Pizza"]. */
  path: string[];
  /** A value for each angle, by its id. */
  tags: Record<string, string>;
  /** The AI wasn't sure. */
  unsure: boolean;
}

export interface LensMerchant extends LensTags {
  name: string;
}

export interface LensPurchase {
  /** YYYY-MM-DD */
  date: string;
  label: string;
  /** Positive is money spent, negative is a refund. */
  amount: number;
  /** The name of one of the merchants. */
  merchant: string;
  note?: string;
  /** Where this purchase differs from the rest of its shop. */
  own?: Partial<LensTags>;
}

export const LENS_FORMAT = "oversight-spending";
const MAX_PURCHASES = 20_000;
const MAX_LEVELS = 6;
const MAX_TEXT = 80;

// ---------------------------------------------------------------------------
// Reading a file
// ---------------------------------------------------------------------------

const readText = (value: unknown): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT) : "";

function readTags(raw: Record<string, unknown>, angles: LensAngle[]): Partial<LensTags> {
  const result: Partial<LensTags> = {};
  if (Array.isArray(raw.path)) {
    const path = raw.path.map(readText).filter(Boolean).slice(0, MAX_LEVELS);
    if (path.length > 0) result.path = path[0] === OLD_UNSORTED ? [UNSORTED] : path;
  }
  if (isRecord(raw.tags)) {
    const given = raw.tags;
    const tags = angles.flatMap(({ id }) => {
      const value = Object.hasOwn(given, id) ? readText(given[id]) : "";
      return value ? [[id, value] as const] : [];
    });
    if (tags.length > 0) result.tags = Object.fromEntries(tags);
  }
  if (typeof raw.unsure === "boolean") result.unsure = raw.unsure;
  return result;
}

const isDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

export type LensResult = { lens: Lens; skipped: number } | { error: string };

/** Check anything claiming to be a lens. What can't be read is counted, not hidden. */
export function parseLens(value: unknown): LensResult {
  if (!isRecord(value) || value.format !== LENS_FORMAT || !Array.isArray(value.purchases)) {
    return { error: "That isn’t a file of tagged spending." };
  }
  if (value.version !== 1) return { error: "That file is from a newer version of Oversight." };
  if (value.purchases.length > MAX_PURCHASES) {
    return { error: `That’s more than ${MAX_PURCHASES.toLocaleString("en-US")} purchases. Try a shorter stretch.` };
  }

  const angles: LensAngle[] = [];
  for (const raw of Array.isArray(value.angles) ? value.angles : []) {
    if (!isRecord(raw)) continue;
    const id = readText(raw.id);
    const label = readText(raw.label);
    if (id && label && !angles.some((angle) => angle.id === id)) angles.push({ id, label });
  }

  const merchants = new Map<string, LensMerchant>();
  for (const raw of Array.isArray(value.merchants) ? value.merchants : []) {
    if (!isRecord(raw)) continue;
    const name = readText(raw.name);
    if (!name || merchants.has(name)) continue;
    merchants.set(name, { path: [UNSORTED], tags: {}, unsure: false, ...readTags(raw, angles), name });
  }

  let skipped = 0;
  const purchases: LensPurchase[] = [];
  for (const raw of value.purchases) {
    const merchant = isRecord(raw) ? readText(raw.merchant) || readText(raw.label) : "";
    if (!isRecord(raw) || !merchant || !isDate(raw.date) || typeof raw.amount !== "number" || !Number.isFinite(raw.amount)) {
      skipped += 1;
      continue;
    }
    if (!merchants.has(merchant)) {
      merchants.set(merchant, { name: merchant, path: [UNSORTED], tags: {}, unsure: false });
    }
    const own = readTags(raw, angles);
    const note = readText(raw.note);
    purchases.push({
      date: raw.date,
      label: readText(raw.label) || merchant,
      amount: Math.round(raw.amount * 100) / 100,
      merchant,
      ...(note && { note }),
      ...(Object.keys(own).length > 0 && { own }),
    });
  }
  if (purchases.length === 0) return { error: "There are no purchases in that file." };
  return { lens: { angles, merchants: [...merchants.values()], purchases }, skipped };
}

/** Read what was dropped or pasted, with or without the fence a chat puts around it. */
export function readLens(text: string): LensResult {
  const body = text.trim().replace(/^```\w*\s*|\s*```$/g, "");
  try {
    return parseLens(JSON.parse(body));
  } catch {
    return { error: "That couldn’t be read. It should be the file Claude made, or all of its text." };
  }
}

/** A lens in the format it is read in. */
export function serializeLens(lens: Lens): string {
  return JSON.stringify({
    format: LENS_FORMAT,
    version: 1,
    angles: lens.angles,
    merchants: lens.merchants,
    purchases: lens.purchases.map(({ own, ...purchase }) => ({ ...purchase, ...own })),
  });
}

// ---------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------

export const UNSORTED = "Uncategorized";
/** What it was called in files made before. */
const OLD_UNSORTED = "Not sorted yet";

export interface LensNode {
  id: string;
  label: string;
  parent: LensNode | null;
  /** 0 for everything. */
  depth: number;
  /** Levels below this one. */
  height: number;
  /** After refunds. */
  total: number;
  purchases: LensPurchase[];
  /** Largest first. */
  children: LensNode[];
  /** Every purchase in here was a guess. */
  isGuess: boolean;
  /** Position of its top-level group, which its colour comes from. */
  hue: number;
}

export function getTags(lens: Lens, purchase: LensPurchase): LensTags {
  const merchant = lens.merchants.find(({ name }) => name === purchase.merchant);
  return mergeTags(merchant, purchase);
}

function mergeTags(merchant: LensMerchant | undefined, { own }: LensPurchase): LensTags {
  return {
    path: own?.path ?? merchant?.path ?? [UNSORTED],
    tags: { ...merchant?.tags, ...own?.tags },
    unsure: own?.unsure ?? merchant?.unsure ?? false,
  };
}

/** Everything, then the angle if one is chosen, then each kind, shop and purchase. */
export function buildLensTree(lens: Lens, angle: string | null = null): LensNode {
  const merchants = new Map(lens.merchants.map((merchant) => [merchant.name, merchant]));
  const usedIds = new Set<string>();
  const createNode = (id: string, label: string, parent: LensNode | null): LensNode => {
    // Ids don't mention the angle, so a shop travels when it's regrouped instead of
    // disappearing. One that ends up in two groups gets a second id.
    const unique = usedIds.has(id) ? `${id}@${parent?.id}` : id;
    usedIds.add(unique);
    const depth = parent ? parent.depth + 1 : 0;
    return { id: unique, label, parent, depth, height: 0, total: 0, purchases: [], children: [], isGuess: false, hue: 0 };
  };

  const root = createNode("all", "All spending", null);
  const childrenOf = new Map<LensNode, Map<string, LensNode>>();
  const childOf = (parent: LensNode, key: string, id: string, label: string): LensNode => {
    let siblings = childrenOf.get(parent);
    if (!siblings) childrenOf.set(parent, (siblings = new Map()));
    let child = siblings.get(key);
    if (!child) {
      child = createNode(id, label, parent);
      siblings.set(key, child);
      parent.children.push(child);
    }
    return child;
  };

  const guesses = new Set<LensPurchase>();
  for (const purchase of lens.purchases) {
    const { path, tags, unsure } = mergeTags(merchants.get(purchase.merchant), purchase);
    if (unsure) guesses.add(purchase);
    let node = root;
    root.purchases.push(purchase);
    if (angle) {
      const value = tags[angle] ?? UNSORTED;
      node = childOf(node, `a:${value}`, `a:${angle}:${value}`, value);
      node.purchases.push(purchase);
    }
    path.forEach((label, level) => {
      node = childOf(node, `g:${label}`, `g:${path.slice(0, level + 1).join("›")}`, label);
      node.purchases.push(purchase);
    });
    node = childOf(node, `m:${purchase.merchant}`, `m:${path.join("›")}›${purchase.merchant}`, purchase.merchant);
    node.purchases.push(purchase);
  }

  const finish = (node: LensNode, hue: number) => {
    node.hue = hue;
    node.isGuess = node.purchases.every((purchase) => guesses.has(purchase));
    node.total = node.purchases.reduce((sum, { amount }) => sum + Math.round(amount * 100), 0) / 100;
    // A shop visited once is as far in as it goes.
    if (node.children.length === 0 && node.purchases.length > 1 && node.id.startsWith("m:")) {
      node.purchases.forEach((purchase, index) => {
        // The shop is known by now, so its visits go by their day.
        const child = createNode(`p:${node.id}:${index}`, formatLensDate(purchase.date), node);
        child.purchases.push(purchase);
        node.children.push(child);
      });
    }
    node.children.forEach((child) => finish(child, hue));
    node.children.sort((a, b) => b.total - a.total);
    node.height = node.children.reduce((height, child) => Math.max(height, child.height + 1), 0);
  };
  finish(root, 0);
  root.children.forEach((child, index) => {
    const paint = (node: LensNode) => {
      node.hue = index;
      node.children.forEach(paint);
    };
    paint(child);
  });
  return root;
}

const hues = new Map<string, number>();

/** Gives every top-level group the colour it had before, so it keeps it from one month to the next. */
export function keepHues(root: LensNode): LensNode {
  const taken = new Set(root.children.flatMap(({ id }) => hues.get(id) ?? []));
  const paint = (node: LensNode, hue: number) => {
    node.hue = hue;
    node.children.forEach((child) => paint(child, hue));
  };
  for (const child of root.children) {
    let hue = hues.get(child.id);
    if (hue === undefined) {
      hue = 0;
      while (taken.has(hue)) hue += 1;
      taken.add(hue);
      hues.set(child.id, hue);
    }
    paint(child, hue);
  }
  return root;
}

export function formatLensDate(date: string, withYear = false): string {
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "Oct 29 to Dec 28", with the years only when they differ. */
export function formatLensSpan(from: string, to: string): string {
  const withYear = from.slice(0, 4) !== to.slice(0, 4);
  return `${formatLensDate(from, withYear)} to ${formatLensDate(to, withYear)}`;
}

export function findLensNode(root: LensNode, id: string): LensNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findLensNode(child, id);
    if (found) return found;
  }
  return null;
}

/** From everything down to this one. */
export function getLensTrail(node: LensNode): LensNode[] {
  return node.parent ? [...getLensTrail(node.parent), node] : [node];
}

/** Going into a group that holds a single group carries on to where it splits. */
export function getLensFocus(node: LensNode): LensNode {
  return node.children.length === 1 && node.children[0].children.length > 0
    ? getLensFocus(node.children[0])
    : node;
}

/** Part of the tree as it's drawn: only what cost something, down to a level of detail. */
export interface LensShape {
  node: LensNode;
  children: LensShape[];
  /** What its drawn parts add up to. Refunds come off totals but have no size. */
  size: number;
}

export function cutLens(node: LensNode, detail: number): LensShape {
  const children =
    detail > 0
      ? node.children.filter(({ total }) => total > 0).map((child) => cutLens(child, detail - 1))
      : [];
  const size = children.length > 0 ? children.reduce((sum, child) => sum + child.size, 0) : Math.max(0, node.total);
  return { node, children, size };
}

/** First and last day, and how many weeks they span. */
export function getLensSpan(purchases: LensPurchase[]): { from: string; to: string; weeks: number } {
  const dates = purchases.map(({ date }) => date).sort();
  const from = dates[0];
  const to = dates[dates.length - 1];
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  return { from, to, weeks: Math.max(1, days / 7) };
}
