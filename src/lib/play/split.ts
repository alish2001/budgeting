import { mentions, type Purchase } from "@/lib/play/ledger";

/** One way of splitting purchases into groups. `word` is for "coffee and the rest". */
export type By = "kind" | "part" | "shop" | "need" | "who" | "how" | "when" | "size" | { word: string };

export const SPLITS: { by: By; say: string; matches: RegExp }[] = [
  { by: "who", say: "Who was it for?", matches: /\b(who|people|person|cat|family|friends)\b/i },
  { by: "how", say: "What was spur of the moment?", matches: /\b(spur|impulse|planned|plan|autopilot|automatic|moment)\b/i },
  { by: "need", say: "Needs and wants", matches: /\b(needs?|wants?)\b/i },
  { by: "when", say: "Weekdays or weekends?", matches: /\b(weekends?|weekdays?|when|days?)\b/i },
  { by: "size", say: "Big and small", matches: /\b(big|small|size|large|little|amount)\b/i },
  { by: "shop", say: "Every shop", matches: /\b(shops?|stores?|merchants?|places?|where)\b/i },
  { by: "kind", say: "What kind of thing?", matches: /\b(kinds?|types?|categor\w+|everything|what)\b/i },
];

/** Deeper into the same question, when someone asks for more detail. */
export function getFiner(by: By): By | null {
  if (by === "kind") return "part";
  if (by === "part") return "shop";
  return by === "shop" ? null : "kind";
}

export function readSplit(text: string, current: By): By | null {
  if (/\b(more|finer|deeper|detail\w*|further|zoom in)\b/i.test(text)) return getFiner(current);
  if (/\b(less|simpler|broader|zoom out)\b/i.test(text)) return "kind";
  // "Coffee and the rest", "just the coffee", "how much is coffee"
  const word = (text.toLowerCase().match(/[a-z’'-]+/g) ?? []).find((said) => said.length > 2 && WORDS_THAT_NAME(said));
  if (word && !/^(home|cat|day|the|for)$/.test(word)) return { word };
  return SPLITS.find(({ matches }) => matches.test(text))?.by ?? (word ? { word } : null);
}

let known: Purchase[] = [];
/** The purchases words are looked up in. */
export function setKnown(purchases: Purchase[]) {
  known = purchases;
}
const WORDS_THAT_NAME = (word: string) => known.some(({ shop }) => mentions(shop, word));

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What someone has put right, by shop: one answer covers every purchase there. */
export type Fixes = Record<string, Partial<Record<string, string>>>;

export function groupOf({ shop, amount, month, day }: Purchase, by: By, fixes: Fixes = {}): string {
  if (typeof by === "object") return mentions(shop, by.word) ? capital(by.word) : "The rest";
  const fixed = fixes[shop.name]?.[by];
  if (fixed) return fixed;
  if (by === "shop") return shop.name;
  if (by === "size") return amount < 10 ? "Under $10" : amount < 50 ? "$10 to $50" : amount < 200 ? "$50 to $200" : "Over $200";
  if (by === "when") {
    const weekday = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, day).getDay();
    return weekday === 0 || weekday === 6 ? "Weekends" : "Weekdays";
  }
  return shop[by];
}

/** Only these come from reading the shop, so only these can be wrong. */
export const canFix = (by: By): by is "kind" | "part" | "need" | "who" | "how" =>
  by === "kind" || by === "part" || by === "need" || by === "who" || by === "how";

export interface Group {
  name: string;
  total: number;
  purchases: Purchase[];
}

const MOST_GROUPS = 9;
export const REMAINDER = "Everything else";

/** Largest first. Past a handful, the small ones are gathered up. */
export function split(purchases: Purchase[], by: By, fixes: Fixes = {}): Group[] {
  const groups = new Map<string, Group>();
  for (const purchase of purchases) {
    const name = groupOf(purchase, by, fixes);
    const group = groups.get(name) ?? { name, total: 0, purchases: [] };
    group.total += purchase.amount;
    group.purchases.push(purchase);
    groups.set(name, group);
  }
  const sorted = [...groups.values()].sort((a, b) => b.total - a.total);
  if (sorted.length <= MOST_GROUPS) return sorted;
  const rest = sorted.slice(MOST_GROUPS - 1);
  return [
    ...sorted.slice(0, MOST_GROUPS - 1),
    {
      name: REMAINDER,
      total: rest.reduce((total, group) => total + group.total, 0),
      purchases: rest.flatMap((group) => group.purchases),
    },
  ];
}

// ---------------------------------------------------------------------------
// Where every dot goes
// ---------------------------------------------------------------------------

export interface Spot {
  x: number;
  y: number;
  r: number;
}

interface Pile {
  radius: number;
  spots: Spot[];
}

const GAP = 0.7;

/** Lays circles around a centre, largest first, each at the first free place on a spiral. */
export function pile(radii: number[]): Pile {
  const order = radii.map((_, index) => index).sort((a, b) => radii[b] - radii[a]);
  const spots: Spot[] = new Array(radii.length);
  const placed: Spot[] = [];
  let radius = 0;
  let reached = 0;
  for (const index of order) {
    const r = radii[index];
    let away = placed.length === 0 ? 0 : reached * 0.6;
    let angle = placed.length * 2.4;
    const stride = Math.max(0.8, r * 0.45);
    for (;;) {
      const x = Math.cos(angle) * away;
      const y = Math.sin(angle) * away;
      if (placed.every((other) => (other.x - x) ** 2 + (other.y - y) ** 2 >= (other.r + r + GAP) ** 2)) {
        spots[index] = { x, y, r };
        placed.push(spots[index]);
        reached = away;
        radius = Math.max(radius, away + r);
        break;
      }
      const turn = stride / Math.max(stride, away);
      angle += turn;
      away += (stride * turn) / (2 * Math.PI);
    }
  }
  return { radius, spots };
}

export interface Placed {
  /** Centre and radius of each group, in pixels. */
  circles: Spot[];
  scale: number;
}

/** Rows of piles, in order, at the largest scale that fits. `label` is the room above each. */
export function arrange(radii: number[], width: number, height: number, label: number): Placed {
  let best: { scale: number; rows: number[][] } = { scale: 0, rows: [] };
  for (let count = 1; count <= radii.length; count += 1) {
    const perRow = Math.ceil(radii.length / count);
    const rows = Array.from({ length: Math.ceil(radii.length / perRow) }, (_, row) =>
      radii.map((_, index) => index).slice(row * perRow, (row + 1) * perRow),
    );
    const tall = rows.reduce((total, row) => total + 2 * Math.max(...row.map((index) => radii[index])), 0);
    const widest = Math.max(...rows.map((row) => row.reduce((total, index) => total + 2 * radii[index], 0)));
    const scale = Math.min(
      (height - rows.length * label) / tall,
      (width - (perRow + 1) * 10) / widest,
    );
    // Room for a name over each, however small its pile
    if (perRow > 1 && width / perRow < 104) continue;
    if (scale > best.scale) best = { scale, rows };
  }
  const { scale, rows } = best;
  const circles: Spot[] = new Array(radii.length);
  const heights = rows.map((row) => 2 * scale * Math.max(...row.map((index) => radii[index])) + label);
  const spare = Math.max(0, height - heights.reduce((total, own) => total + own, 0)) / (rows.length + 1);
  let top = spare;
  rows.forEach((row, rowIndex) => {
    // Small piles still get the width of their name
    const widths = row.map((index) => Math.max(2 * radii[index] * scale, Math.min(104, width / row.length - 6)));
    const gap = (width - widths.reduce((total, own) => total + own, 0)) / (row.length + 1);
    let left = gap;
    row.forEach((index, place) => {
      const r = radii[index] * scale;
      circles[index] = { x: left + widths[place] / 2, y: top + label + (heights[rowIndex] - label) / 2, r };
      left += widths[place] + gap;
    });
    top += heights[rowIndex] + spare;
  });
  return { circles, scale };
}
