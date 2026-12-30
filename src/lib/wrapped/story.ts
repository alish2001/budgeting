import { UNSORTED, type Lens } from "@/lib/lens";

/**
 * A year of tagged purchases as a short story. Every figure is worked out here from
 * the purchases alone, and the screens only draw what this says.
 */
export interface WrappedPurchase {
  date: string;
  /** Days since the story's first day. */
  day: number;
  /** Position in `months`. */
  month: number;
  /** 0 is Sunday. */
  weekday: number;
  /** After refunds, so always above zero. */
  amount: number;
  /** Position in `kinds`. */
  kind: number;
  /** Position in `places`. */
  place: number;
}

export interface WrappedKind {
  label: string;
  total: number;
}

export interface WrappedPlace {
  name: string;
  /** Purchases there. */
  visits: number;
  total: number;
  kind: number;
  /** False for bank fees and the like, which nobody visits. They come last. */
  isPlace: boolean;
}

export interface WrappedMonth {
  /** YYYY-MM */
  key: string;
  total: number;
  count: number;
  /** The kind furthest above its usual month, if any is. Rent takes the most in all of them. */
  standout: number | null;
}

export interface WrappedStory {
  /** "2026", or how long it covers when it isn't one calendar year. */
  title: string;
  isCalendarYear: boolean;
  from: string;
  to: string;
  days: number;
  /** Oldest first. */
  purchases: WrappedPurchase[];
  total: number;
  /** The middle purchase. */
  typical: number;
  /** Largest first. */
  kinds: WrappedKind[];
  /** Most visited first. */
  places: WrappedPlace[];
  /** How many are real places. */
  placeCount: number;
  placesOnce: number;
  months: WrappedMonth[];
  fullestMonth: number;
  favourite: { place: number; weekday: number | null; daysInARow: number } | null;
  /** Three places to guess the favourite from, by name. Empty when it'd be a coin toss. */
  guesses: number[];
  /** Position in `purchases` of the largest that isn't a regular bill. */
  big: number | null;
  you: { name: string; because: string };
}

const DAY = 86_400_000;
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (time: number) => new Date(time).toISOString().slice(0, 10);
const round = (amount: number) => Math.round(amount * 100) / 100;
const sum = (amounts: number[]) => round(amounts.reduce((total, amount) => total + amount, 0));

/** Take refunds off what they gave back, so a returned coat was never bought. */
function settleRefunds(purchases: Lens["purchases"]): Lens["purchases"] {
  const owed = new Map<string, number>();
  for (const { amount, merchant } of purchases) {
    if (amount < 0) owed.set(merchant, (owed.get(merchant) ?? 0) - amount);
  }
  const settled: Lens["purchases"] = [];
  // From the latest back: a refund is usually for something recent.
  for (const purchase of [...purchases].sort((a, b) => b.date.localeCompare(a.date))) {
    if (purchase.amount <= 0) continue;
    const back = Math.min(purchase.amount, owed.get(purchase.merchant) ?? 0);
    if (back > 0) owed.set(purchase.merchant, (owed.get(purchase.merchant) ?? 0) - back);
    const amount = round(purchase.amount - back);
    if (amount > 0) settled.push({ ...purchase, amount });
  }
  return settled.reverse();
}

/** One calendar year if nearly everything is in it, or else the last twelve months. */
function pickSpan(purchases: Lens["purchases"]) {
  const last = purchases[purchases.length - 1].date;
  const year = last.slice(0, 4);
  const yearBack = toTime(last) - 364 * DAY;
  const recent = purchases.filter(({ date }) => toTime(date) >= yearBack);
  const inYear = recent.filter(({ date }) => date.startsWith(year));
  const covered = (toTime(last) - toTime(inYear[0].date)) / DAY;
  if (inYear.length >= recent.length * 0.9 && covered > 270) {
    return { from: `${year}-01-01`, to: last, title: year, isCalendarYear: true };
  }
  // Counted from the first purchase in those months, not from an empty stretch before it
  const from = recent[0].date;
  const months = Math.round((toTime(last) - toTime(from)) / DAY / 30.4);
  const title = months >= 12 ? "last 12 months" : months >= 2 ? `last ${months} months` : "last few weeks";
  return { from, to: last, title, isCalendarYear: false };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const getWeekdayName = (weekday: number) => WEEKDAYS[weekday];

export function getMonthName(key: string, length: "long" | "short" | "narrow" = "long"): string {
  return new Intl.DateTimeFormat("en-US", { month: length, timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));
}

/** Money that went somewhere without anyone going there. */
const NOT_A_PLACE = /\b(fees?|interest|e-?transfers?|transfers?|atm|withdrawals?|tax(es)?|cheques?|unknown)\b/i;

/** Fewer than this isn't a year worth retelling. */
export const FEWEST_PURCHASES = 20;

export function getWrapped(lens: Lens): WrappedStory | null {
  const settled = settleRefunds(lens.purchases);
  if (settled.length < FEWEST_PURCHASES) return null;
  const { from, to, title, isCalendarYear } = pickSpan(settled);
  const kept = settled.filter(({ date }) => date >= from);
  if (kept.length < FEWEST_PURCHASES) return null;

  const merchants = new Map(lens.merchants.map((merchant) => [merchant.name, merchant]));
  const kindOf = (purchase: Lens["purchases"][number]) =>
    (purchase.own?.path ?? merchants.get(purchase.merchant)?.path ?? [UNSORTED])[0];

  const group = <Key,>(keyOf: (purchase: Lens["purchases"][number]) => Key) => {
    const groups = new Map<Key, Lens["purchases"]>();
    for (const purchase of kept) {
      const key = keyOf(purchase);
      const list = groups.get(key);
      if (list) list.push(purchase);
      else groups.set(key, [purchase]);
    }
    return groups;
  };

  const kinds = [...group(kindOf)]
    .map(([label, list]) => ({ label, total: sum(list.map(({ amount }) => amount)) }))
    .sort((a, b) => b.total - a.total);
  const kindAt = new Map(kinds.map(({ label }, index) => [label, index]));

  const places = [...group(({ merchant }) => merchant)]
    .map(([name, list]) => ({
      name,
      visits: list.length,
      total: sum(list.map(({ amount }) => amount)),
      kind: kindAt.get(kindOf(list[0]))!,
      isPlace: !NOT_A_PLACE.test(name),
    }))
    .sort((a, b) => Number(b.isPlace) - Number(a.isPlace) || b.visits - a.visits || b.total - a.total);
  const placeAt = new Map(places.map(({ name }, index) => [name, index]));

  const monthKeys: string[] = [];
  for (let key = from.slice(0, 7); key <= to.slice(0, 7); ) {
    monthKeys.push(key);
    const [year, month] = key.split("-").map(Number);
    key = toDate(Date.UTC(year, month, 1)).slice(0, 7);
  }
  const start = toTime(from);
  const purchases = kept.map((purchase): WrappedPurchase => ({
    date: purchase.date,
    day: Math.round((toTime(purchase.date) - start) / DAY),
    month: monthKeys.indexOf(purchase.date.slice(0, 7)),
    weekday: new Date(toTime(purchase.date)).getUTCDay(),
    amount: purchase.amount,
    kind: kindAt.get(kindOf(purchase))!,
    place: placeAt.get(purchase.merchant)!,
  }));

  const months = monthKeys.map((key, index): WrappedMonth => {
    const list = purchases.filter(({ month }) => month === index);
    const above = kinds.map(
      ({ total }, kind) =>
        sum(list.filter((purchase) => purchase.kind === kind).map(({ amount }) => amount)) - total / monthKeys.length,
    );
    const most = Math.max(...above);
    return {
      key,
      count: list.length,
      total: sum(list.map(({ amount }) => amount)),
      standout: most > 25 ? above.indexOf(most) : null,
    };
  });
  const fullestMonth = months.reduce((best, { total }, index) => (total > months[best].total ? index : best), 0);

  const total = sum(purchases.map(({ amount }) => amount));
  const amounts = purchases.map(({ amount }) => amount).sort((a, b) => a - b);
  const visited = places.filter(({ isPlace }) => isPlace);
  const favourite = getFavourite(purchases, visited);
  const big = getBig(purchases, places);

  return {
    title,
    isCalendarYear,
    from,
    to,
    days: Math.round((toTime(to) - start) / DAY) + 1,
    purchases,
    total,
    typical: amounts[Math.floor(amounts.length / 2)],
    kinds,
    places,
    placeCount: visited.length,
    placesOnce: visited.filter(({ visits }) => visits === 1).length,
    months,
    fullestMonth,
    favourite,
    guesses: favourite ? getGuesses(visited) : [],
    big,
    you: getYou(purchases, visited, total, big),
  };
}

function getFavourite(purchases: WrappedPurchase[], places: WrappedPlace[]): WrappedStory["favourite"] {
  // Sharing first place isn't being the favourite
  if (places.length === 0 || places[0].visits < 5 || places[1]?.visits === places[0].visits) return null;
  const visits = purchases.filter(({ place }) => place === 0);
  const byWeekday = WEEKDAYS.map((_, weekday) => visits.filter((visit) => visit.weekday === weekday).length);
  const most = Math.max(...byWeekday);
  const days = [...new Set(visits.map(({ day }) => day))];
  let run = 1;
  let daysInARow = 1;
  for (let index = 1; index < days.length; index += 1) {
    run = days[index] === days[index - 1] + 1 ? run + 1 : 1;
    daysInARow = Math.max(daysInARow, run);
  }
  const isClear = byWeekday.filter((count) => count === most).length === 1 && most >= 3;
  return { place: 0, weekday: isClear ? byWeekday.indexOf(most) : null, daysInARow };
}

function getGuesses(places: WrappedPlace[]): number[] {
  const others = [1, 2].filter((index) => places[index]?.visits >= 3);
  if (others.length < 2) return [];
  return [0, ...others].sort((a, b) => places[a].name.localeCompare(places[b].name));
}

/** Rent is large every month, so it's nobody's big moment. Neither is a transfer. */
function getBig(purchases: WrappedPurchase[], places: WrappedPlace[]): number | null {
  const monthsAt = places.map(() => new Set<number>());
  purchases.forEach(({ place, month }) => monthsAt[place].add(month));
  let big: number | null = null;
  purchases.forEach(({ amount, place }, index) => {
    if (monthsAt[place].size >= 4 || !places[place].isPlace) return;
    if (big === null || amount > purchases[big].amount) big = index;
  });
  return big;
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** Whichever is furthest from an ordinary year, and always with the figure that says so. */
function getYou(
  purchases: WrappedPurchase[],
  places: WrappedPlace[],
  total: number,
  big: number | null,
): WrappedStory["you"] {
  const count = purchases.length;
  const once = places.filter(({ visits }) => visits === 1).length;
  const topFive = places.slice(0, 5).reduce((visits, place) => visits + place.visits, 0) / count;
  const weekend = purchases.filter(({ weekday }) => weekday === 0 || weekday === 6).length / count;
  const bigShare = big === null ? 0 : purchases[big].amount / total;
  const [strongest] = [
    {
      name: "Explorer",
      strength: once / count / 0.12,
      because: `${once} of your ${places.length} places were one-time visits.`,
    },
    {
      name: "Regular",
      strength: topFive / 0.4,
      because: `Your top five places got ${percent(topFive)} of your visits.`,
    },
    {
      name: "Weekender",
      strength: weekend / 0.36,
      because: `${percent(weekend)} of it happened on a Saturday or Sunday.`,
    },
    {
      name: "Headliner",
      strength: bigShare / 0.08,
      because: `One purchase was ${percent(bigShare)} of the whole year.`,
    },
  ].sort((a, b) => b.strength - a.strength);
  return { name: strongest.name, because: strongest.because };
}

/** Bank notes are 152.4 mm long in Canada, and 156 mm in the US. */
const NOTE_METRES = 0.1524;
const NOTES_IN_BUNDLE = 100;
const MOST_BUNDLES = 42;

const NOTES = [
  { worth: 5, name: "fives" },
  { worth: 20, name: "twenties" },
  { worth: 100, name: "hundreds" },
];

/** The total as cash: the smallest note that still makes a pile you can take in. */
export function getCash(total: number) {
  const note = NOTES.find(({ worth }) => total / worth / NOTES_IN_BUNDLE <= MOST_BUNDLES) ?? NOTES[2];
  const count = Math.round(total / note.worth);
  return {
    name: note.name,
    count,
    metres: Math.round(count * NOTE_METRES),
    bundles: Math.min(200, Math.max(1, Math.round(count / NOTES_IN_BUNDLE))),
  };
}
