/**
 * Made-up purchases for the samples under /play. The same every time, so what a
 * sample says can be checked. The tags are what an AI would write once per shop.
 */

/** The samples live on this day, so their words and figures always agree. */
export const SAMPLE_TODAY = { month: "2026-12", day: 17 };

/** The person the samples are about. The month matches the app's sample plan. */
export const PERSON = { income: 5850, spending: 3524, saving: 1100, left: 1226, cash: 14_200 };

export interface Shop {
  name: string;
  kind: string;
  part: string;
  need: string;
  who: string;
  how: string;
  words: string;
}

export interface Purchase {
  id: string;
  shop: Shop;
  amount: number;
  /** "YYYY-MM" */
  month: string;
  day: number;
}

const ME = "Just me";
const US = "The two of us";
const CAT = "The cat";
const OTHERS = "Friends and family";
const AUTO = "On autopilot";
const PLANNED = "Planned";
const SPUR = "Spur of the moment";

type Row = [name: string, kind: string, part: string, need: string, who: string, how: string, words: string, low: number, high: number, times: number | "day", day?: number];

/** The last figures: from and to in dollars, then times a month, or a fixed day. */
const ROWS: Row[] = [
  ["Rent", "Home", "Rent", "Needs", US, AUTO, "housing apartment", 1850, 1850, "day", 1],
  ["Lakeside Hydro", "Home", "Bills", "Needs", US, AUTO, "utilities electricity power", 112, 146, "day", 12],
  ["Northline Internet", "Home", "Bills", "Needs", US, AUTO, "utilities wifi", 65, 65, "day", 5],
  ["Pocket Mobile", "Home", "Bills", "Needs", ME, AUTO, "phone utilities", 45, 45, "day", 8],
  ["Fern Grocer", "Food", "Groceries", "Needs", US, PLANNED, "supermarket", 62, 104, 4],
  ["Corner Market", "Food", "Groceries", "Needs", US, SPUR, "convenience snacks", 8, 26, 5],
  ["Sunday Farmers’ Market", "Food", "Groceries", "Wants", US, PLANNED, "vegetables", 18, 42, 2],
  ["Kettle & Crumb", "Food", "Coffee", "Wants", ME, SPUR, "cafe coffee latte", 4, 8, 9],
  ["Second Cup of the Day", "Food", "Coffee", "Wants", ME, SPUR, "cafe coffee", 4, 7, 4],
  ["Noodle Bar Kiko", "Food", "Eating out", "Wants", US, PLANNED, "restaurant dinner ramen", 38, 66, 2],
  ["Taqueria Luz", "Food", "Eating out", "Wants", OTHERS, SPUR, "restaurant dinner tacos", 24, 48, 2],
  ["Late Night Pizza", "Food", "Eating out", "Wants", ME, SPUR, "restaurant pizza takeout delivery", 16, 29, 2],
  ["City Transit", "Getting around", "Transit", "Needs", ME, AUTO, "bus subway", 156, 156, "day", 2],
  ["Hop Rides", "Getting around", "Rides", "Wants", ME, SPUR, "taxi uber cab", 11, 27, 3],
  ["Fable Books", "Fun", "Hobbies", "Wants", ME, SPUR, "reading books", 14, 38, 1],
  ["The Climbing Barn", "Fun", "Hobbies", "Wants", US, PLANNED, "sport gym climbing", 44, 44, "day", 6],
  ["Tuneful", "Fun", "Subscriptions", "Wants", ME, AUTO, "music streaming", 11.99, 11.99, "day", 21],
  ["Loop Music", "Fun", "Subscriptions", "Wants", US, AUTO, "music streaming", 10.99, 10.99, "day", 14],
  ["Matinee+", "Fun", "Subscriptions", "Wants", US, AUTO, "films tv streaming", 16.99, 16.99, "day", 3],
  ["Rail & Sky", "Fun", "Travel", "Wants", US, PLANNED, "trips flights train holiday", 90, 260, 1],
  ["Paper Lantern Gifts", "Fun", "Gifts", "Wants", OTHERS, PLANNED, "presents", 22, 68, 1],
  ["Whisker Supply", "Cat", "Supplies", "Needs", CAT, PLANNED, "pet litter", 34, 52, 1],
  ["Dr. Paws", "Cat", "Vet", "Needs", CAT, PLANNED, "pet health", 60, 95, 0.4],
  ["Feather on a String Co.", "Cat", "Toys", "Wants", CAT, SPUR, "pet toy", 6, 19, 1],
];

/** Eating out creeps up from September, for the normal sample to notice. */
const CREEP: Record<string, number> = { "2026-09": 1.15, "2026-10": 1.4, "2026-11": 1.6, "2026-12": 1.7 };

export const BILLS = new Set(["Rent", "Bills", "Transit"]);

function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const MONTHS = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`);

export function daysIn(month: string): number {
  return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
}

function writeLedger(): Purchase[] {
  const random = createRandom(20);
  const purchases: Purchase[] = [];
  for (const month of MONTHS) {
    for (const [name, kind, part, need, who, how, words, low, high, times, fixedDay] of ROWS) {
      const shop = SHOPS.get(name) ?? { name, kind, part, need, who, how, words };
      SHOPS.set(name, shop);
      const creep = part === "Eating out" ? (CREEP[month] ?? 1) : 1;
      const count = times === "day" ? 1 : Math.floor(times * Math.sqrt(creep) + random());
      for (let index = 0; index < count; index += 1) {
        // Spread through the month, or the picture of a normal one is all noise
        const day = fixedDay ?? 1 + Math.floor(((index + random()) / count) * daysIn(month));
        const amount = low === high ? low : Math.round((low + random() * (high - low)) * Math.sqrt(creep) * 100) / 100;
        if (month === SAMPLE_TODAY.month && day > SAMPLE_TODAY.day) continue;
        purchases.push({ id: `${month}-${name}-${index}`, shop, amount, month, day });
      }
    }
  }
  return purchases;
}

const SHOPS = new Map<string, Shop>();
export const LEDGER = writeLedger();

export const sum = (purchases: Purchase[]) => purchases.reduce((total, { amount }) => total + amount, 0);

/** Everything about a shop that can be asked for by name. */
export function mentions({ name, kind, part, words }: Shop, word: string): boolean {
  const singular = word.toLowerCase().replace(/(?<=\w{3})s$/, "");
  return [name, kind, part, ...words.split(" ")].some((text) =>
    text.toLowerCase().split(/[\s&]+/).some((own) => own.replace(/(?<=\w{3})s$/, "") === singular) ||
    text.toLowerCase() === word.toLowerCase(),
  );
}
